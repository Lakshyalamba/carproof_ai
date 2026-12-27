import { z } from "zod";
import {
  costLabels,
  currencies,
  validAmount,
  type CostField,
} from "./purchase-money";
export type { PurchasePlan } from "./purchase-money";
export { summarizePurchase } from "./purchase-money";
const money = z.string().regex(validAmount);
export const PurchasePlanSchema = z.strictObject({
  currency: z.enum(currencies),
  amounts: z.partialRecord(
    z.enum(Object.keys(costLabels) as [CostField, ...CostField[]]),
    money,
  ),
});
