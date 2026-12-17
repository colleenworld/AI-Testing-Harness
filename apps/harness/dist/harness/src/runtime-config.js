const config = {};
export function setRuntimeConfig(next) {
    Object.assign(config, next);
}
export function getRuntimeConfig() {
    return { ...config };
}
