import { GoogleGenAI, type Content, type Part } from "@google/genai";
import OpenAI from "openai";
import { config } from "../config.js";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; args: Record<string, unknown> };
export type Msg =
  | { role: "user"; text: string }
  /** `raw` is the provider's own message, replayed untouched. Gemini needs its thought signatures back or it rejects the next call. */
  | { role: "assistant"; text: string; calls: ToolCall[]; raw?: unknown }
  | { role: "tool"; results: { call: ToolCall; output: unknown }[] };
export type Step = { text: string; calls: ToolCall[]; raw: unknown; usage: { input: number; output: number } };
export type Request = { system: string; messages: Msg[]; tools: ToolDef[]; onText: (delta: string) => void; signal?: AbortSignal };
export interface Provider { step(r: Request): Promise<Step> }

const parseArgs = (s: string): Record<string, unknown> => { try { const v = JSON.parse(s || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };

class Gemini implements Provider {
  private ai = new GoogleGenAI({ apiKey: config.ai.apiKey, ...(config.ai.baseUrl ? { httpOptions: { baseUrl: config.ai.baseUrl } } : {}) });
  async step({ system, messages, tools, onText, signal }: Request): Promise<Step> {
    const contents: Content[] = messages.map((m) => {
      if (m.role === "user") return { role: "user", parts: [{ text: m.text }] };
      if (m.role === "assistant") return (m.raw as Content | undefined) ?? { role: "model", parts: [{ text: m.text || "(no text)" }] };
      return { role: "user", parts: m.results.map(({ call, output }): Part => ({ functionResponse: { ...(call.id.startsWith("local-") ? {} : { id: call.id }), name: call.name, response: { output } } })) };
    });
    const stream = await this.ai.models.generateContentStream({
      model: config.ai.model, contents,
      config: { systemInstruction: system, tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }], ...(signal ? { abortSignal: signal } : {}) },
    });
    const parts: Part[] = [];
    const usage = { input: 0, output: 0 };
    let text = "";
    for await (const chunk of stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        parts.push(part);
        if (part.text && !part.thought) { text += part.text; onText(part.text); }
      }
      if (chunk.usageMetadata) {
        usage.input = chunk.usageMetadata.promptTokenCount ?? usage.input;
        usage.output = (chunk.usageMetadata.candidatesTokenCount ?? 0) + (chunk.usageMetadata.thoughtsTokenCount ?? 0) || usage.output;
      }
    }
    const calls = parts.filter((p) => p.functionCall?.name).map((p, i) => ({ id: p.functionCall!.id ?? `local-${Date.now()}-${i}`, name: p.functionCall!.name!, args: (p.functionCall!.args ?? {}) as Record<string, unknown> }));
    return { text, calls, raw: { role: "model", parts }, usage };
  }
}

class OpenAIProvider implements Provider {
  private ai = new OpenAI({ apiKey: config.ai.apiKey, ...(config.ai.baseUrl ? { baseURL: config.ai.baseUrl } : {}) });
  async step({ system, messages, tools, onText, signal }: Request): Promise<Step> {
    const history: OpenAI.Chat.ChatCompletionMessageParam[] = messages.flatMap((m): OpenAI.Chat.ChatCompletionMessageParam[] => {
      if (m.role === "user") return [{ role: "user", content: m.text }];
      if (m.role === "tool") return m.results.map(({ call, output }) => ({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output) }));
      return [{ role: "assistant", content: m.text || null, ...(m.calls.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) }];
    });
    const stream = await this.ai.chat.completions.create({
      model: config.ai.model, stream: true, stream_options: { include_usage: true }, messages: [{ role: "system", content: system }, ...history],
      tools: tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } })),
    }, signal ? { signal } : {});
    const partial: { id: string; name: string; args: string }[] = [];
    const usage = { input: 0, output: 0 };
    let text = "";
    for await (const chunk of stream) {
      if (chunk.usage) { usage.input = chunk.usage.prompt_tokens; usage.output = chunk.usage.completion_tokens; }
      const d = chunk.choices[0]?.delta;
      if (d?.content) { text += d.content; onText(d.content); }
      for (const t of d?.tool_calls ?? []) {
        const c = (partial[t.index] ??= { id: "", name: "", args: "" });
        if (t.id) c.id = t.id;
        if (t.function?.name) c.name += t.function.name;
        if (t.function?.arguments) c.args += t.function.arguments;
      }
    }
    return { text, calls: partial.filter(Boolean).map((c) => ({ id: c.id, name: c.name, args: parseArgs(c.args) })), raw: null, usage };
  }
}

export const createProvider = (): Provider => (config.ai.provider === "gemini" ? new Gemini() : new OpenAIProvider());

/** Null unless the owner has set both prices, because a guessed price would make the cost report wrong. */
export function costUsd(usage: { input: number; output: number }): number | null {
  const { inputPricePerM: i, outputPricePerM: o } = config.ai;
  return i === null || o === null ? null : (usage.input * i + usage.output * o) / 1_000_000;
}
