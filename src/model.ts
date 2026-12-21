// One place to swap the model. Llama 3.3 ("@cf/meta/llama-3.3-70b-instruct-fp8-fast")
// was tried first, but via workers-ai-provider it streamed every token twice,
// which corrupted tool-call JSON. Gemma 4 handles streamed tool calls correctly.
export const MODEL_ID = "@cf/google/gemma-4-26b-a4b-it";
