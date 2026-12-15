import { studioMetrics } from "@/lib/domain/staff";
import { api, json, managers, staff } from "@/lib/http";

export const GET = api(async () => {
  const user = await staff(managers);
  return json(await studioMetrics(user.id));
});
