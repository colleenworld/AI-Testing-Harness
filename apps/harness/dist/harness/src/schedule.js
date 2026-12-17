import { defineSchedule } from '@prisma/composer-prisma-cloud/cron';
// The installed cron module accepts intervals, not calendar expressions.
export const schedule = defineSchedule({ dailyPipeline: '60s' });
