export function isPipelineSchedulerEnabled(
  requested: string | undefined,
  composerManaged: boolean | undefined,
): boolean {
  return !composerManaged && (requested === undefined || requested.toLowerCase() === 'true')
}
