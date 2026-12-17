export class ModelOutput {
    model_name;
    task_id;
    category;
    prompt;
    raw_output;
    ground_truth;
    latency_ms;
    constructor(model_name, task, raw_output, latency) {
        this.model_name = model_name;
        this.task_id = task.task_id;
        this.category = task.category;
        this.prompt = task.prompt;
        this.ground_truth = task.dynamic_ground_truth;
        this.raw_output = raw_output;
        this.latency_ms = latency;
    }
}
export class InferenceErrorOutput extends ModelOutput {
}
