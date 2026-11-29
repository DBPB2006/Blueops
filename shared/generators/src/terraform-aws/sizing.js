/**
 * Adaptive AWS Sizing & Topology Planner
 * Derives exact-fit AWS network/compute/database sizing from Blueprint
 * components, zones, and operational requirements (no over- or under-provisioning).
 */

const RDS_INSTANCE_BY_BUDGET = Object.freeze({
  low: 'db.t4g.micro',
  moderate: 'db.t4g.small',
  unconstrained: 'db.t4g.medium'
});

const CACHE_NODE_BY_BUDGET = Object.freeze({
  low: 'cache.t4g.micro',
  moderate: 'cache.t4g.small',
  unconstrained: 'cache.r6g.large'
});

const FARGATE_BY_TIER = Object.freeze({
  low: Object.freeze({ cpu: 256, memory: 512 }),
  moderate: Object.freeze({ cpu: 512, memory: 1024 }),
  high: Object.freeze({ cpu: 1024, memory: 2048 })
});

function resolveAwsTopologyPlan(blueprint) {
  const components = Array.isArray(blueprint?.components) ? blueprint.components : [];
  const req = blueprint?.requirements || {};

  const availability = req.availability || 'single_instance';
  const budget = req.budget || 'low';
  const expectedUsers = req.expectedUsers || 'low';
  const isHa = availability === 'survive_server_failure';

  const frontends = components.filter((c) => c.kind === 'static_frontend');
  const apis = components.filter((c) => c.kind === 'api_service');
  const workers = components.filter((c) => c.kind === 'background_worker');
  const rdsDatabases = components.filter((c) => c.kind === 'postgres' || c.kind === 'mysql');
  const caches = components.filter((c) => c.kind === 'redis');
  const mongoDbs = components.filter((c) => c.kind === 'mongodb');
  const queues = components.filter((c) => c.kind === 'queue');
  const buckets = components.filter((c) => c.kind === 'storage_bucket');

  const httpServices = [...frontends, ...apis];
  const computeServices = [...frontends, ...apis, ...workers];

  const hasPrivateComponents = components.some((c) => c.zone === 'private');
  const hasPrivateCompute = [...apis, ...workers].some((c) => c.zone === 'private');
  const hasPrivateSubnetGroupResource =
    rdsDatabases.length > 0 || caches.length > 0 || mongoDbs.length > 0;

  // ALB is included for HA, multi-service routing, private HTTP APIs, or non-low budgets;
  // skipped for single-instance + low-budget single public service to avoid ~$16/mo waste.
  const singlePublicHttpOnly =
    !isHa &&
    budget === 'low' &&
    httpServices.length === 1 &&
    httpServices[0].zone === 'public' &&
    (httpServices[0].replicas?.min || 1) === 1;

  const needsAlb = httpServices.length > 0 && !singlePublicHttpOnly;
  const publicSubnetCount = (needsAlb || isHa) ? 2 : (httpServices.length > 0 || hasPrivateCompute ? 1 : 0);

  let privateSubnetCount = 0;
  if (hasPrivateComponents) {
    privateSubnetCount = (hasPrivateSubnetGroupResource || isHa) ? 2 : 1;
  }

  // Only private compute needs a NAT Gateway for outbound image pulls / API calls.
  // Managed RDS/ElastiCache in private subnets do not need a NAT Gateway (~$32/mo saved).
  const needsNatGateway = hasPrivateCompute;

  let fargateSize = FARGATE_BY_TIER.low;
  if (expectedUsers === 'high' && budget !== 'low') {
    fargateSize = FARGATE_BY_TIER.high;
  } else if (expectedUsers !== 'low' && budget !== 'low') {
    fargateSize = FARGATE_BY_TIER.moderate;
  }

  return {
    availability,
    budget,
    expectedUsers,
    isHa,
    frontends,
    apis,
    workers,
    rdsDatabases,
    caches,
    mongoDbs,
    queues,
    buckets,
    httpServices,
    computeServices,
    needsAlb,
    publicSubnetCount,
    privateSubnetCount,
    needsNatGateway,
    rdsInstanceClass: RDS_INSTANCE_BY_BUDGET[budget] || 'db.t4g.micro',
    rdsMultiAz: isHa && budget !== 'low',
    cacheNodeType: CACHE_NODE_BY_BUDGET[budget] || 'cache.t4g.micro',
    fargateCpu: fargateSize.cpu,
    fargateMemory: fargateSize.memory
  };
}

module.exports = {
  resolveAwsTopologyPlan
};
