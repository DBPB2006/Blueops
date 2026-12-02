const {
  BlueprintSchema,
  BlueprintStatusSchema,
  BlueprintRevisionMetadataSchema
} = require('./blueprint');

const {
  BaseComponentSchema,
  ReplicasSchema,
  ApiServiceComponentSchema,
  StaticFrontendComponentSchema,
  BackgroundWorkerComponentSchema,
  PostgresComponentSchema,
  MySqlComponentSchema,
  MongoDbComponentSchema,
  RedisComponentSchema,
  QueueComponentSchema,
  StorageBucketComponentSchema,
  ComponentSchema
} = require('./components');

const {
  ConnectionPurposeSchema,
  ConnectionSchema
} = require('./connections');

const {
  RequirementsSchema,
  AvailabilityTierSchema,
  BudgetTierSchema,
  ExpectedUsersTierSchema,
  SecurityTierSchema
} = require('./requirements');

const {
  ConfidenceSchema,
  EvidenceSchema,
  AnalysisSourceSchema,
  DetectedServiceRoleSchema,
  PackageManagerSchema,
  DetectedServiceSchema,
  DetectedDependencyKindSchema,
  DetectedDependencySchema,
  AnalysisResultSchema
} = require('./analysis');

const {
  RUNNER_COMMAND_ALLOWLIST,
  RunnerActionSchema,
  ExecutionJobStatusSchema,
  ExecutionJobTargetSchema,
  ArtifactRoleSchema,
  SafeRelativePathSchema,
  ExecutionJobArtifactSchema,
  ExecutionJobStepSchema,
  ExecutionJobSchema,
  PlanResourceChangeSchema,
  PlanSummarySchema,
  DeploymentEndpointSchema,
  DeploymentOutputsSchema,
  isSafeRelativePath
} = require('./jobs');

module.exports = {
  // Blueprint and Revision
  BlueprintSchema,
  BlueprintStatusSchema,
  BlueprintRevisionMetadataSchema,

  // Components
  BaseComponentSchema,
  ReplicasSchema,
  ApiServiceComponentSchema,
  StaticFrontendComponentSchema,
  BackgroundWorkerComponentSchema,
  PostgresComponentSchema,
  MySqlComponentSchema,
  MongoDbComponentSchema,
  RedisComponentSchema,
  QueueComponentSchema,
  StorageBucketComponentSchema,
  ComponentSchema,

  // Connections
  ConnectionPurposeSchema,
  ConnectionSchema,

  // Requirements
  RequirementsSchema,
  AvailabilityTierSchema,
  BudgetTierSchema,
  ExpectedUsersTierSchema,
  SecurityTierSchema,

  // Static Analysis Result
  ConfidenceSchema,
  EvidenceSchema,
  AnalysisSourceSchema,
  DetectedServiceRoleSchema,
  PackageManagerSchema,
  DetectedServiceSchema,
  DetectedDependencyKindSchema,
  DetectedDependencySchema,
  AnalysisResultSchema,

  // Execution Jobs & Runner Allowlist
  RUNNER_COMMAND_ALLOWLIST,
  RunnerActionSchema,
  ExecutionJobStatusSchema,
  ExecutionJobTargetSchema,
  ArtifactRoleSchema,
  SafeRelativePathSchema,
  ExecutionJobArtifactSchema,
  ExecutionJobStepSchema,
  ExecutionJobSchema,
  PlanResourceChangeSchema,
  PlanSummarySchema,
  DeploymentEndpointSchema,
  DeploymentOutputsSchema,
  isSafeRelativePath
};
