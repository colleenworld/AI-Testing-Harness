export function isPipelineSchedulerEnabled(requested, composerManaged) {
    return !composerManaged && (requested === undefined || requested.toLowerCase() === 'true');
}
