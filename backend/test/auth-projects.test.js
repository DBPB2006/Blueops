const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const { createProtect } = require('../src/middleware/authMiddleware');
const { createAuthController } = require('../src/controllers/authController');
const { createProjectController } = require('../src/controllers/projectController');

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

function createInMemoryDb() {
  let seq = 1;
  const users = [];
  const projects = [];

  return {
    users,
    projects,
    user: {
      async findUnique({ where, select }) {
        const found = users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) || null;
        if (!found) return null;
        if (!select) return { ...found };
        const picked = {};
        for (const key of Object.keys(select)) {
          if (select[key]) picked[key] = found[key];
        }
        return picked;
      },
      async create({ data, select }) {
        const row = {
          id: `user_${seq++}`,
          email: data.email,
          passwordHash: data.passwordHash,
          createdAt: new Date(),
          updatedAt: new Date()
        };
        users.push(row);
        if (!select) return { ...row };
        const picked = {};
        for (const key of Object.keys(select)) {
          if (select[key]) picked[key] = row[key];
        }
        return picked;
      }
    },
    project: {
      async findMany({ where }) {
        return projects.filter((p) => p.ownerId === where.ownerId);
      },
      async findUnique({ where }) {
        return projects.find((p) => p.id === where.id) || null;
      },
      async create({ data }) {
        const row = {
          id: `proj_${seq++}`,
          name: data.name,
          description: data.description ?? null,
          repoUrl: data.repoUrl ?? null,
          ownerId: data.ownerId,
          createdAt: new Date(),
          updatedAt: new Date()
        };
        projects.push(row);
        return { ...row };
      },
      async update({ where, data }) {
        const idx = projects.findIndex((p) => p.id === where.id);
        projects[idx] = { ...projects[idx], ...data, updatedAt: new Date() };
        return { ...projects[idx] };
      },
      async delete({ where }) {
        const idx = projects.findIndex((p) => p.id === where.id);
        if (idx >= 0) projects.splice(idx, 1);
      }
    }
  };
}

describe('Auth Middleware & Controller (Prisma)', () => {
  const SECRET = 'test-jwt-secret';

  it('registers, logs in, and hides passwordHash', async () => {
    const db = createInMemoryDb();
    const auth = createAuthController({
      db,
      getSecret: () => SECRET,
      getExpiresIn: () => '1h'
    });

    const regRes = createMockRes();
    await auth.register({ body: { email: 'Dev@BlueOps.io', password: 'password123' } }, regRes);

    assert.equal(regRes.statusCode, 201);
    assert.equal(regRes.body.data.user.email, 'dev@blueops.io');
    assert.equal(regRes.body.data.user.passwordHash, undefined);
    assert.ok(regRes.body.data.token);

    // Duplicate email rejected with 409
    await assert.rejects(
      () => auth.register({ body: { email: 'dev@blueops.io', password: 'password123' } }, createMockRes()),
      (err) => err.statusCode === 409
    );

    // Login succeeds with valid credentials
    const loginRes = createMockRes();
    await auth.login({ body: { email: 'dev@blueops.io', password: 'password123' } }, loginRes);
    assert.equal(loginRes.statusCode, 200);
    assert.ok(loginRes.body.data.token);

    // Wrong password rejected with 401
    await assert.rejects(
      () => auth.login({ body: { email: 'dev@blueops.io', password: 'wrong' } }, createMockRes()),
      (err) => err.statusCode === 401
    );
  });

  it('rejects valid JWT when user account no longer exists (null-check fix)', async () => {
    const db = createInMemoryDb();
    const protect = createProtect({ db, getSecret: () => SECRET });
    const orphanToken = jwt.sign({ id: 'deleted_user_99' }, SECRET, { expiresIn: '1h' });

    const req = { headers: { authorization: `Bearer ${orphanToken}` } };
    let nextCalled = false;

    await assert.rejects(
      () => protect(req, createMockRes(), () => { nextCalled = true; }),
      (err) => err.statusCode === 401
    );
    assert.equal(nextCalled, false);
  });

  it('attaches safe req.user when JWT and user exist', async () => {
    const db = createInMemoryDb();
    const auth = createAuthController({ db, getSecret: () => SECRET, getExpiresIn: () => '1h' });
    const regRes = createMockRes();
    await auth.register({ body: { email: 'alice@blueops.io', password: 'password123' } }, regRes);

    const protect = createProtect({ db, getSecret: () => SECRET });
    const req = { headers: { authorization: `Bearer ${regRes.body.data.token}` } };
    let nextCalled = false;

    await protect(req, createMockRes(), () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.user.email, 'alice@blueops.io');
    assert.equal(req.user.passwordHash, undefined);
  });
});

describe('Project Controller (Prisma)', () => {
  it('enforces ownership, prevents ownerId mass assignment, and isolates projects', async () => {
    const db = createInMemoryDb();
    const projects = createProjectController({ db });

    const alice = { id: 'user_alice', email: 'alice@blueops.io' };
    const bob = { id: 'user_bob', email: 'bob@blueops.io' };

    // Create project ignores injected ownerId
    const createRes = createMockRes();
    await projects.createProject({
      user: alice,
      body: { name: 'Storefront', description: 'Main app', ownerId: 'user_bob' }
    }, createRes);

    assert.equal(createRes.statusCode, 201);
    assert.equal(createRes.body.data.ownerId, 'user_alice');
    const projectId = createRes.body.data.id;

    // Bob cannot read, update, or delete Alice's project
    await assert.rejects(
      () => projects.getProject({ user: bob, params: { id: projectId } }, createMockRes()),
      (err) => err.statusCode === 403
    );

    await assert.rejects(
      () => projects.updateProject({ user: bob, params: { id: projectId }, body: { name: 'Hacked' } }, createMockRes()),
      (err) => err.statusCode === 403
    );

    await assert.rejects(
      () => projects.deleteProject({ user: bob, params: { id: projectId } }, createMockRes()),
      (err) => err.statusCode === 403
    );

    // Alice updates safely without changing ownerId
    const updateRes = createMockRes();
    await projects.updateProject({
      user: alice,
      params: { id: projectId },
      body: { name: 'Storefront v2', ownerId: 'user_bob' }
    }, updateRes);
    assert.equal(updateRes.statusCode, 200);
    assert.equal(updateRes.body.data.name, 'Storefront v2');
    assert.equal(updateRes.body.data.ownerId, 'user_alice');

    // Rejects unsafe or malformed repoUrl values
    await assert.rejects(
      () => projects.createProject({
        user: alice,
        body: { name: 'Bad Repo', repoUrl: 'javascript:alert(1)' }
      }, createMockRes()),
      (err) => err.statusCode === 400
    );

    await assert.rejects(
      () => projects.updateProject({
        user: alice,
        params: { id: projectId },
        body: { repoUrl: 'not a valid url' }
      }, createMockRes()),
      (err) => err.statusCode === 400
    );

    // Accepts valid https repoUrl and clears empty string to null
    const validRepoRes = createMockRes();
    await projects.updateProject({
      user: alice,
      params: { id: projectId },
      body: { repoUrl: 'https://github.com/blueops/sample-app' }
    }, validRepoRes);
    assert.equal(validRepoRes.statusCode, 200);
    assert.equal(validRepoRes.body.data.repoUrl, 'https://github.com/blueops/sample-app');

    const clearRepoRes = createMockRes();
    await projects.updateProject({
      user: alice,
      params: { id: projectId },
      body: { repoUrl: '   ' }
    }, clearRepoRes);
    assert.equal(clearRepoRes.statusCode, 200);
    assert.equal(clearRepoRes.body.data.repoUrl, null);
  });
});
