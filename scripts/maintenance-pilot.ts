import pilot from "../data/maintenance-pilot.json";
import { ReferenceSchema } from "../server/domain";

export const pilotSource = pilot.source;
export const pilotReferences = pilot.passages.map((passage) =>
  ReferenceSchema.parse({ ...pilotSource, ...passage, synthetic: false }),
);
