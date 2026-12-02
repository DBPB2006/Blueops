const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { sampleFixture, brokenFixture } = require('@blueops/schema/fixtures');
const { createBlueprintService } = require('../src/services/BlueprintService');
const { createBlueprintController } = require('../src/controllers/blueprintController');

function clone(obj) {
  return structuredClone(obj);
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

function createInMemoryBlueprintDb() {
  let seq = 1;
  const projects = [
    { id: 'proj_1', ownerId: 'user_alice', name: 'Storefront' }
  ];
  const blueprintVersions = [];
  const generatedArtifacts = [];

  const generatedArtifactDelegate = {
    async deleteMany({ where }) {
      for (let i = generatedArtifacts.length - 1; i >= 0; i--) {
        if (generatedArtifacts[i].blueprintVersionId === where.blueprintVersionId) {
          generatedArtifacts.splice(i, 1);
        }
      }
    },
    async create({ data }) {
      const row = {
        id: `art_${seq++}`,
        ...clone(data),
        createdAt: new Date()
      };
      generatedArtifacts.push(row);
      return clone(row);
    },
    async findMany({ where }) {
      return generatedArtifacts
        .filter((a) => a.blueprintVersionId === where.blueprintVersionId && (!where.target || a.target === where.target))
        .map(clone);
    }
  };

  const blueprintVersionDelegate = {
    async findMany({ where, orderBy, select }) {
      let rows = blueprintVersions.filter((r) => r.projectId === where.projectId);
      if (orderBy?.version === 'desc') {
        rows = rows.slice().sort((a, b) => b.version - a.version);
      }
      return rows.map((row) => {
        if (!select) return clone(row);
        const out = {};
        for (const k of Object.keys(select)) {
          if (select[k]) out[k] = row[k] instanceof Date ? new Date(row[k]) : clone(row[k]);
        }
        return out;
      });
    },
    async findFirst({ where, orderBy }) {
      let rows = blueprintVersions.filter((r) => r.projectId === where.projectId);
      if (orderBy?.version === 'desc') {
        rows = rows.slice().sort((a, b) => b.version - a.version);
      }
      return rows[0] ? clone(rows[0]) : null;
    },
    async findUnique({ where }) {
      const key = where.projectId_version;
      const found = blueprintVersions.find(
        (r) => r.projectId === key.projectId && r.version === key.version
      );
      return found ? clone(found) : null;
    },
    async create({ data }) {
      const duplicate = blueprintVersions.some(
        (r) => r.projectId === data.projectId && r.version === data.version
      );
      if (duplicate) {
        const err = new Error('Unique constraint failed');
        err.code = 'P2002';
        throw err;
      }
      const now = new Date();
      const row = {
        id: `bpv_${seq++}`,
        projectId: data.projectId,
        version: data.version,
        status: data.status || 'draft',
        definition: clone(data.definition),
        layout: data.layout ? clone(data.layout) : null,
        validationSummary: data.validationSummary ? clone(data.validationSummary) : null,
        approvedById: data.approvedById ?? null,
        approvedAt: data.approvedAt ?? null,
        createdAt: now,
        updatedAt: now
      };
      blueprintVersions.push(row);
      return clone(row);
    },
    async update({ where, data }) {
      const idx = blueprintVersions.findIndex((r) => r.id === where.id);
      if (idx < 0) {
        const err = new Error('Record not found');
        err.code = 'P2025';
        throw err;
      }
      blueprintVersions[idx] = {
        ...blueprintVersions[idx],
        ...clone(data),
        updatedAt: new Date()
      };
      return clone(blueprintVersions[idx]);
    }
  };

  return {
    projects,
    blueprintVersions,
    generatedArtifacts,
    project: {
      async findUnique({ where }) {
        return projects.find((p) => p.id === where.id) || null;
      }
    },
    blueprintVersion: blueprintVersionDelegate,
    generatedArtifact: generatedArtifactDelegate,
    async $transaction(fn) {
      return fn({
        blueprintVersion: blueprintVersionDelegate,
        generatedArtifact: generatedArtifactDelegate
      });
    }
  };
}

describe('Express App Bootstrap (Zero Mongoose)', () => {
  it('loads backend/src/app.js cleanly with Prisma & @blueops packages', () => {
    const app = require('../src/app');
    assert.equal(typeof app, 'function');
  });
});

describe('BlueprintService - Immutable Versioning & Server Approval Gate', () => {
  it('creates v1 draft and updates v1 in place while still in draft', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    const v1First = await service.saveDraft('proj_1', {
      definition: brokenFixture,
      layout: { nodes: { web: { x: 10, y: 20 } }, viewport: { x: 0, y: 0, zoom: 1 } }
    });

    assert.equal(v1First.version, 1);
    assert.equal(v1First.status, 'draft');
    assert.equal(v1First.validationSummary.valid, false);
    assert.ok(v1First.validationSummary.errorCount > 0);

    // Fix the draft while still in 'draft' -> updates v1 in place
    const v1Second = await service.saveDraft('proj_1', {
      definition: sampleFixture
    });

    assert.equal(v1Second.version, 1);
    assert.equal(v1Second.status, 'draft');
    assert.equal(v1Second.validationSummary.valid, true);
    assert.equal(db.blueprintVersions.length, 1);
    // Preserves previously saved layout when omitted
    assert.deepEqual(v1Second.layout.nodes.web, { x: 10, y: 20 });
  });

  it('rejects server-side approve (422) when Blueprint has validation errors', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    await service.saveDraft('proj_1', { definition: brokenFixture });

    await assert.rejects(
      () => service.approveVersion('proj_1', 1, 'user_alice'),
      (err) => err.statusCode === 422 && err.details?.errorCount > 0
    );

    const v1 = await service.getVersion('proj_1', 1);
    assert.equal(v1.status, 'draft');
    assert.equal(v1.approvedById, null);
  });

  it('locks valid Blueprint on approve and spawns v2 on subsequent edits without mutating v1', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    await service.saveDraft('proj_1', {
      definition: sampleFixture,
      layout: { nodes: { web: { x: 100, y: 150 } } }
    });

    const { revision: approvedV1, validation } = await service.approveVersion('proj_1', 1, 'user_alice');
    assert.equal(validation.valid, true);
    assert.equal(approvedV1.status, 'approved');
    assert.equal(approvedV1.approvedById, 'user_alice');
    assert.ok(approvedV1.approvedAt instanceof Date);

    // Cannot approve an already approved version
    await assert.rejects(
      () => service.approveVersion('proj_1', 1, 'user_alice'),
      (err) => err.statusCode === 409
    );

    // Editing after approval creates v2 (draft) while v1 stays untouched
    const edited = clone(sampleFixture);
    edited.name = 'Storefront v2';
    const v2 = await service.saveDraft('proj_1', { definition: edited });

    assert.equal(v2.version, 2);
    assert.equal(v2.status, 'draft');
    assert.equal(v2.definition.version, 2);
    assert.equal(db.blueprintVersions.length, 2);

    const originalV1 = await service.getVersion('proj_1', 1);
    assert.equal(originalV1.status, 'approved');
    assert.equal(originalV1.definition.name, sampleFixture.name);
  });

  it('promotes draft -> validated via validateVersion and spawns v2 on next edit', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    await service.saveDraft('proj_1', { definition: sampleFixture });
    const { revision: validatedV1 } = await service.validateVersion('proj_1', 1);
    assert.equal(validatedV1.status, 'validated');

    const v2 = await service.saveDraft('proj_1', { definition: sampleFixture });
    assert.equal(v2.version, 2);
    assert.equal(v2.status, 'draft');
  });

  it('updates visual layout separately without mutating logical definition', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    await service.saveDraft('proj_1', { definition: sampleFixture });
    const updated = await service.updateLayout('proj_1', 1, {
      nodes: { web: { x: 300, y: 400 } },
      viewport: { x: 10, y: 20, zoom: 1.25 }
    });

    assert.deepEqual(updated.layout.nodes.web, { x: 300, y: 400 });
    assert.equal(updated.definition.components.length, sampleFixture.components.length);
  });

  it('rejects layout mutation on approved blueprint versions (409)', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    await service.saveDraft('proj_1', { definition: sampleFixture });
    await service.approveVersion('proj_1', 1, 'user_alice');

    await assert.rejects(
      () => service.updateLayout('proj_1', 1, { nodes: { web: { x: 1, y: 2 } } }),
      (err) => err.statusCode === 409
    );
  });

  it('requires warning acknowledgement before approving a blueprint with warnings', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });

    const bpWithWarning = clone(sampleFixture);
    // Low budget with min replicas = 3 triggers a requirements warning (not an error)
    bpWithWarning.components[1].replicas = { min: 3, max: 4 };

    await service.saveDraft('proj_1', { definition: bpWithWarning });

    await assert.rejects(
      () => service.approveVersion('proj_1', 1, 'user_alice'),
      (err) => err.statusCode === 422 && err.details?.warningCount > 0
    );

    const { revision } = await service.approveVersion('proj_1', 1, 'user_alice', {
      acknowledgeWarnings: true
    });
    assert.equal(revision.status, 'approved');
  });
});

describe('BlueprintController - Ownership & HTTP Validation', () => {
  it('blocks non-owners (403), validates version params (400), and executes full flow', async () => {
    const db = createInMemoryBlueprintDb();
    const service = createBlueprintService({ db });
    const controller = createBlueprintController({ db, blueprintService: service });

    const alice = { id: 'user_alice' };
    const bob = { id: 'user_bob' };

    // Bob blocked from saving draft on Alice's project
    await assert.rejects(
      () => controller.saveDraftBlueprint({
        user: bob,
        params: { projectId: 'proj_1' },
        body: { definition: sampleFixture }
      }, createMockRes()),
      (err) => err.statusCode === 403
    );

    // Invalid version param rejected with 400
    await assert.rejects(
      () => controller.getBlueprintByVersion({
        user: alice,
        params: { projectId: 'proj_1', version: 'abc' }
      }, createMockRes()),
      (err) => err.statusCode === 400
    );

    // Alice saves draft, approves, and lists versions
    const saveRes = createMockRes();
    await controller.saveDraftBlueprint({
      user: alice,
      params: { projectId: 'proj_1' },
      body: { definition: sampleFixture }
    }, saveRes);
    assert.equal(saveRes.statusCode, 200);
    assert.equal(saveRes.body.data.version, 1);

    const approveRes = createMockRes();
    await controller.approveBlueprintVersion({
      user: alice,
      params: { projectId: 'proj_1', version: '1' }
    }, approveRes);
    assert.equal(approveRes.statusCode, 200);
    assert.equal(approveRes.body.data.revision.status, 'approved');

    const listRes = createMockRes();
    await controller.listBlueprints({
      user: alice,
      params: { projectId: 'proj_1' }
    }, listRes);
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.data.length, 1);

    // Rejects explicit { layout: null } cleanly with 400
    await assert.rejects(
      () => controller.updateBlueprintLayout({
        user: alice,
        params: { projectId: 'proj_1', version: '1' },
        body: { layout: null }
      }, createMockRes()),
      (err) => err.statusCode === 400
    );
  });
});
