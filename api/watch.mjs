/* Private: only Vercel's scheduler can start this. Looks for something to tell the family's phones. */
import { handleSchedule } from '@vercel/schedules';
import { watch } from '../online/entry.mjs';
export const POST = handleSchedule(async () => { console.log(await watch()); });
