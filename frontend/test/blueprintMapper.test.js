import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPONENT_CATALOG,
  createStarterBlueprint,
  createDefaultComponent,
  createDefaultLayout,
  blueprintToFlow,
  applyValidationPatch,
  runClientValidation,
  inferConnectionPurpose,
} from '../src/utils/blueprintMapper.js';

test('createStarterBlueprint passes canonical schema & client validation cleanly', () => {
  const bp = createStarterBlueprint('proj-1', 1);
  const res = runClientValidation(bp);
  assert.equal(res.errorCount, 0);
  assert.equal(res.valid, true);
});

test('all 9 canonical component kinds create schema-valid components without cloud jargon', () => {
  const bp = createStarterBlueprint('proj-1', 1);
  const all = [...bp.components];

  for (const item of COMPONENT_CATALOG) {
    assert.doesNotMatch(
      `${item.title} ${item.description}`,
      /\b(docker|kubernetes|terraform|ecs|fargate|vpc|subnet|alb)\b/i
    );
    const created = createDefaultComponent(item.kind, all);
    all.push(created);
  }

  const expanded = { ...bp, components: all };
  const validation = runClientValidation(expanded);
  assert.equal(validation.errorCount, 0);
});

test('blueprintToFlow keeps layout coordinates isolated from Blueprint definition', () => {
  const bp = createStarterBlueprint('proj-1', 1);
  const layout = createDefaultLayout(bp);
  const flow = blueprintToFlow(bp, layout, runClientValidation(bp));

  assert.equal(flow.nodes.length, 2);
  assert.equal(flow.edges.length, 1);
  assert.equal(bp.components[0].position, undefined);
  assert.equal(bp.components[0].x, undefined);
  assert.equal(flow.edges[0].data.purposeLabel, 'Reads & Writes Data');
});

test('applyValidationPatch fixes validator errors deterministically', () => {
  const bp = createStarterBlueprint('proj-1', 1);
  const haBroken = {
    ...bp,
    requirements: {
      ...bp.requirements,
      availability: 'survive_server_failure',
    },
  };

  const before = runClientValidation(haBroken);
  assert.ok(before.errorCount > 0);
  const haIssue = before.errors.find((i) => i.code === 'REQUIREMENTS_HA_SINGLE_REPLICA');
  assert.ok(haIssue);
  assert.ok(haIssue.fix);

  const patched = applyValidationPatch(haBroken, haIssue);
  const after = runClientValidation(patched);
  assert.equal(after.errorCount, 0);
});

test('inferConnectionPurpose chooses logical purposes cleanly', () => {
  assert.equal(
    inferConnectionPurpose({ kind: 'api_service' }, { kind: 'redis' }),
    'caches'
  );
  assert.equal(
    inferConnectionPurpose({ kind: 'api_service' }, { kind: 'storage_bucket' }),
    'stores_objects'
  );
  assert.equal(
    inferConnectionPurpose({ kind: 'static_frontend' }, { kind: 'api_service' }),
    'sends_requests'
  );
});
