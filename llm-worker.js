import { AutoProcessor, Qwen3_5ForConditionalGeneration, env } from "./runtime/transformers-4.3.2.js";

const modelId = "onnx-community/Qwen3.5-0.8B-ONNX-OPT";
const revision = "9a4c21d8f724176b0a7edaaed36303044451886e";
const base = "https://huggingface.co/" + modelId + "/resolve/" + revision + "/";
const files = new Map([
  ["config.json", [2849, "36fed6a902ccd06ef19a452bd5a0750bd88fe347d06ab75ef515615bac5b296d"]],
  ["generation_config.json", [248, "dc0cbe66543f310896469b7b1448af792f403293a1080baaf04d586c57b23e48"]],
  ["processor_config.json", [1300, "14932921ca485d458a04dafd8069fbb0a4505622a48208d19ed247115801385b"]],
  ["preprocessor_config.json", [336, "6a970fd06f30e6943b3e2c14d5d3b42d49b06cf99b99103d56689bef462d90f8"]],
  ["tokenizer_config.json", [10069, "5dcac2c1306b11d1e18ec4c024a174bded2ca3178ce87b0aa590711696407f3d"]],
  ["tokenizer.json", [19226111, "89da80cc6689bef4d90cc1028249436975ffb0814618f1d93c65310e05801a9b"]],
  ["chat_template.jinja", [7755, "273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80"]],
  ["onnx/decoder_model_merged_q4f16.onnx", [697833, "bd556c6ba812cb7c46328d0caf05e9c3a7e3b8b644add85ae21ad7054524d387"]],
  ["onnx/decoder_model_merged_q4f16.onnx_data", [435777536, "e3459410bf09b756150fb590778f09a52dda85ca1426f65ecac18192fac18b91"]],
  ["onnx/embed_tokens_q4f16.onnx", [1064, "8218531ac44ae9978d50647f1d907c53c308f758514b992504238c77843c254d"]],
  ["onnx/embed_tokens_q4f16.onnx_data", [147005440, "ec4a1f13ff942653b52000a7a0ec40504110d8be9a0ecab2da4d3063588ed563"]],
  ["onnx/vision_encoder_q4f16.onnx", [213118, "1e76d0c16c1c196e7e6f33053284369e0bc82b10bdc2f14bdf103f86ae5eb11a"]],
  ["onnx/vision_encoder_q4f16.onnx_data", [61919744, "0847376fcef41cb3874a21f0eb1b75428502537e16f360bdbf854e71ef552319"]]
]);
const update = text => self.postMessage({ type: "progress", text });
const sizes = new Map();
let last = 0;
let failure;
async function checkedFile(url) {
  const path = String(url);
  // Nested processor requests may omit revision. Only fetch the pinned URL below.
  const auto = base.replace(revision, "main");
  const name = path.startsWith(base) ? path.slice(base.length) : path.startsWith(auto) ? path.slice(auto.length) : "";
  if (!files.has(name)) return new Response("", { status: 404 });
  const [size, expected] = files.get(name);
  try {
    const request = () => fetch(base + name, {
      credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      signal: AbortSignal.timeout(900000)
    });
    const response = await request().catch(error => {
      if (error.name !== "TypeError") throw error;
      return request();
    });
    if (!response.ok || !response.body) throw Error("HTTP " + response.status);
    const reader = response.body.getReader();
    const data = new Uint8Array(size);
    let offset = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw Error("size");
      data.set(value, offset);
      offset += value.length;
      sizes.set(name, offset);
      if (performance.now() - last > 250) {
        last = performance.now();
        const mb = Math.floor([...sizes.values()].reduce((a, b) => a + b, 0) / 1e6);
        update("Qwenを取得中　" + mb + " / 約665 MB");
      }
    }
    const digest = await crypto.subtle.digest("SHA-256", data);
    const hex = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
    if (offset !== size || hex !== expected) throw Error("hash");
    if (name.endsWith(".onnx_data") && size > 400000000) update("モデルを確認し、WebGPUの準備をしています…");
    return new Response(data, { headers: { "content-length": String(size) } });
  } catch (error) {
    failure = ["hash", "size"].includes(error.message) ? "モデルファイルの照合に失敗しました。再取得してください。" :
      "モデルを取得できませんでした。通信と、Hugging Faceへの接続が許可されているかを確認してください。";
    console.warn("Qwen asset", name, error.name);
    throw error;
  }
}

env.allowLocalModels = false;
env.useBrowserCache = false;
env.useWasmCache = false;
env.fetch = checkedFile;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL("./runtime/ort-wasm-simd-threaded.asyncify.js", self.location.href).href,
  wasm: new URL("./runtime/ort-wasm-simd-threaded.asyncify.wasm", self.location.href).href
};

let model, processor;
async function prepare() {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter?.features.has("shader-f16")) {
    failure = "この環境では必要なWebGPU機能（shader-f16）を確認できません。対応PCの新しいChromeやEdgeで試してください。";
    throw Error("adapter");
  }
  env.backends.onnx.webgpu.adapter = adapter;
  update("Qwenのファイルを取得しています…");
  processor = await AutoProcessor.from_pretrained(modelId, { revision });
  model = await Qwen3_5ForConditionalGeneration.from_pretrained(modelId, { revision, device: "webgpu", dtype: "q4f16" });
}

self.onmessage = async ({ data: messages }) => {
  try {
    if (!model) await prepare();
    update("WebGPUで声かけを生成中… 初回は少し時間がかかります。");
    const start = performance.now();
    const chat = messages.map(({ role, content }) => ({ role, content: [{ type: "text", text: content }] }));
    const prompt = processor.apply_chat_template(chat, { add_generation_prompt: true, enable_thinking: false });
    const inputs = await processor(prompt, null, null, { add_special_tokens: false });
    const output = await model.generate({ ...inputs, max_new_tokens: 64, do_sample: false, repetition_penalty: 1.05 });
    const tokens = output.tolist()[0].slice(inputs.input_ids.dims[1]);
    const text = processor.tokenizer.decode(tokens, { skip_special_tokens: true });
    self.postMessage({ type: "done", text, ms: performance.now() - start, limit: tokens.length === 64 });
  } catch (error) {
    console.warn("Qwen generation", error.name, error.stack?.split("\n").slice(1, 3));
    self.postMessage({ type: "error", text: failure || "WebGPUで生成できませんでした。ほかのタブを閉じ、空きメモリを確保して再度お試しください。" });
  }
};
