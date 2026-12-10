import Anthropic from "@anthropic-ai/sdk";
import { env } from "../env.js";

/** The one place a Claude client is built. Key and endpoint come only from our config. */
export function anthropicClient(): Anthropic | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, authToken: null, baseURL: env.ANTHROPIC_API_URL });
}
