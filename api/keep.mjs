/* Private: only Vercel's scheduler can start this. */
import { handleSchedule } from '@vercel/schedules';
import { keep } from '../online/entry.mjs';
export const POST = handleSchedule(async () => { await keep(); });
