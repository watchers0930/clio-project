import { autologAdmin, dbCheck } from './db';
import { listRange } from './item-request';
import { listItems } from './items-service';
export async function itemsPayload(userId: string, input: { from?: string; to?: string }) {
  const { from, to } = listRange(input);
  const [items, weeks] = await Promise.all([
    listItems(userId, { from, to }),
    autologAdmin().rpc('autolog_list_weeks', { p_user: userId, p_from: from, p_to: to }),
  ]);
  dbCheck(weeks.error);
  return { items, weeks: weeks.data ?? [] };
}
