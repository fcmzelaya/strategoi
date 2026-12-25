import envelopeSchema from "./schemas/envelope.schema.json" with { type: "json" };
import estimateSchema from "./schemas/Estimate.schema.json" with { type: "json" };
import graphSchema from "./schemas/Graph.schema.json" with { type: "json" };
import pipelineSchema from "./schemas/Pipeline.schema.json" with { type: "json" };

export { envelopeSchema };

// The schema for each kind's spec. Adding a kind = one schema file + one line here.
export const specSchemas: Record<string, object> = {
  Estimate: estimateSchema,
  Graph: graphSchema,
  Pipeline: pipelineSchema,
};
