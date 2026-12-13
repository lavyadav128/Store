import crypto from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import Groq from "groq-sdk";
import fetch from "node-fetch";
import ClaudeBrainConfig from "../schema/ClaudeBrainConfig.model.js";

export const CLAUDE_MODELS = [
  { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4 (Recommended — Speed + Strategy)" },
  { id: "claude-opus-4-20250514", label: "Claude Opus 4 (Deepest Viral & Script Intelligence)" },
  { id: "claude-3-5-haiku-20241022", label: "Claude 3.5 Haiku (Ultra-Fast High Volume)" },
];

function getEncryptionKey() {
  const secret = process.env.JWT_SECRET || "eduportal_claude_brain_secret_2026";
  return crypto.createHash("sha256").update(secret).digest();
}

function encryptKey(plain = "") {
  if (!plain) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptKey(payload = "") {
  if (!payload || !payload.includes(":")) return "";
  try {
    const [ivHex, tagHex, dataHex] = payload.split(":");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]).toString("utf8");
  } catch (_) {
    return "";
  }
}

function maskKey(key = "") {
  const clean = String(key || "").trim();
  if (clean.length <= 12) return clean ? "sk-ant-***" : "";
  return `${clean.slice(0, 10)}...${clean.slice(-4)}`;
}

async function getConfigDoc() {
  let doc = await ClaudeBrainConfig.findOne({ key: "default" });
  if (!doc) doc = await ClaudeBrainConfig.create({ key: "default" });
  return doc;
}

export const ROUTING_MODES = [
  { id: "auto_failover", label: "Auto Failover (Antigravity -> Anthropic -> Gateways -> Free Pool)" },
  { id: "antigravity_first", label: "Antigravity API Key First -> Gateways -> Anthropic -> Free Pool" },
  { id: "omniroute_first", label: "OmniRoute First -> Antigravity -> FreeLLMAPI -> Anthropic" },
  { id: "freellmapi_first", label: "FreeLLMAPI First -> Antigravity -> OmniRoute -> Anthropic" },
  { id: "anthropic_first", label: "Anthropic Direct First -> Antigravity -> Gateways -> Free Pool" },
];

export const ANTIGRAVITY_TARGETS = [
  { id: "gemini-3-flash-preview", label: "Antigravity / Gemini 3 Flash Preview (Fast + JSON, Recommended)" },
  { id: "antigravity-preview-09-2026", label: "Antigravity Cloud Agent (v1beta/interactions remote)" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro (Deep Viral Strategy)" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (High Volume)" },
];

const DEFAULT_GATEWAY_URLS = {
  antigravity: "https://generativelanguage.googleapis.com/v1beta",
  omniroute: "http://localhost:20128/v1",
  freellmapi: "http://localhost:3001/v1",
};

const DEFAULT_GATEWAY_MODELS = {
  antigravity: "gemini-3-flash-preview",
  omniroute: "auto",
  freellmapi: "auto:smart",
};

function normalizeGatewayBaseUrl(rawUrl = "", fallbackUrl = "") {
  const input = String(rawUrl || fallbackUrl || "").trim().replace(/\/+$/, "");
  if (!input) return "";
  const parsed = new URL(input);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Gateway Base URL must start with http:// or https://");
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (!normalizedPath || normalizedPath === "") {
    parsed.pathname = "/v1";
  }
  return parsed.toString().replace(/\/+$/, "");
}

function hasUsableEnv(name) {
  const v = String(process.env[name] || "").trim();
  return Boolean(v && !v.includes("your_") && !v.includes("placeholder"));
}

async function resolveGatewayCredentials(doc, provider) {
  if (provider === "antigravity") {
    const saved = doc?.gateways?.antigravity || {};
    const envAgKey = hasUsableEnv("ANTIGRAVITY_API_KEY")
      ? process.env.ANTIGRAVITY_API_KEY.trim()
      : hasUsableEnv("GEMINI_API_KEY")
      ? process.env.GEMINI_API_KEY.trim()
      : "";
    const dbKey = decryptKey(saved.encryptedApiKey);
    const apiKey = dbKey || envAgKey;
    const enabled = Boolean(saved.enabled || envAgKey);
    return {
      provider: "antigravity",
      enabled,
      baseUrl: saved.baseUrl || DEFAULT_GATEWAY_URLS.antigravity,
      apiKey,
      source: dbKey ? "admin_config" : hasUsableEnv("ANTIGRAVITY_API_KEY") ? "env:antigravity" : envAgKey ? "env:gemini" : "not_configured",
      keyHint: dbKey ? (saved.keyHint || maskKey(dbKey)) : (envAgKey ? maskKey(envAgKey) : ""),
      model: hasUsableEnv("ANTIGRAVITY_MODEL")
        ? process.env.ANTIGRAVITY_MODEL.trim()
        : (saved.model || DEFAULT_GATEWAY_MODELS.antigravity),
      lastVerifiedAt: saved.lastVerifiedAt || null,
      lastError: saved.lastError || "",
    };
  }

  const isOmni = provider === "omniroute";
  const envUrl = isOmni ? process.env.OMNIROUTE_BASE_URL : process.env.FREELLMAPI_BASE_URL;
  const envKey = isOmni ? process.env.OMNIROUTE_API_KEY : process.env.FREELLMAPI_API_KEY;
  const envModel = isOmni ? process.env.OMNIROUTE_MODEL : process.env.FREELLMAPI_MODEL;

  const saved = doc?.gateways?.[provider] || {};
  const baseUrlRaw = (envUrl && !envUrl.includes("your_")) ? envUrl : (saved.baseUrl || DEFAULT_GATEWAY_URLS[provider]);
  let baseUrl = DEFAULT_GATEWAY_URLS[provider];
  try {
    baseUrl = normalizeGatewayBaseUrl(baseUrlRaw, DEFAULT_GATEWAY_URLS[provider]);
  } catch (_) {}

  const envHasKey = Boolean(envKey && !envKey.includes("your_"));
  const dbKey = decryptKey(saved.encryptedApiKey);
  const apiKey = envHasKey ? envKey.trim() : dbKey;
  const enabled = Boolean(envUrl || envHasKey || saved.enabled);

  return {
    provider,
    enabled,
    baseUrl,
    apiKey,
    source: envHasKey || envUrl ? "env" : (saved.enabled ? "admin_config" : "not_configured"),
    keyHint: envHasKey ? maskKey(envKey) : (saved.keyHint || (apiKey ? maskKey(apiKey) : "")),
    model: (envModel && !envModel.includes("your_")) ? envModel.trim() : (saved.model || DEFAULT_GATEWAY_MODELS[provider]),
    lastVerifiedAt: saved.lastVerifiedAt || null,
    lastError: saved.lastError || "",
  };
}

export async function resolveClaudeCredentials() {
  const doc = await getConfigDoc();
  const envKey = String(process.env.ANTHROPIC_API_KEY || "").trim();
  const hasEnvAnthropic = Boolean(envKey && !envKey.includes("your_"));
  const dbKey = decryptKey(doc.encryptedApiKey);

  const [antigravity, omniroute, freellmapi] = await Promise.all([
    resolveGatewayCredentials(doc, "antigravity"),
    resolveGatewayCredentials(doc, "omniroute"),
    resolveGatewayCredentials(doc, "freellmapi"),
  ]);

  const routingMode = process.env.AI_ROUTING_MODE || doc.routingMode || "auto_failover";
  const freePoolProviders = [
    hasUsableEnv("GEMINI_API_KEY") ? "gemini" : null,
    hasUsableEnv("GROQ_API_KEY") ? "groq" : null,
    hasUsableEnv("OPENROUTER_API_KEY") ? "openrouter" : null,
  ].filter(Boolean);

  return {
    apiKey: hasEnvAnthropic ? envKey : dbKey,
    source: hasEnvAnthropic ? "env" : (dbKey ? "admin_config" : "not_configured"),
    keyHint: hasEnvAnthropic ? maskKey(envKey) : (dbKey ? (doc.keyHint || maskKey(dbKey)) : ""),
    model: process.env.CLAUDE_MODEL || doc.defaultModel || CLAUDE_MODELS[0].id,
    routingMode,
    antigravity,
    omniroute,
    freellmapi,
    freePoolProviders,
    doc,
  };
}

export async function getClaudeStatus() {
  const creds = await resolveClaudeCredentials();
  const antigravityConnected = Boolean(creds.antigravity?.enabled && creds.antigravity?.apiKey);
  const anthropicConnected = Boolean(creds.apiKey);
  const omniConnected = Boolean(creds.omniroute?.enabled);
  const freeLlmConnected = Boolean(creds.freellmapi?.enabled);
  const freePoolReady = (creds.freePoolProviders || []).length > 0;

  let activeBrainLabel = "Deterministic Preview";
  if (antigravityConnected && (creds.routingMode === "antigravity_first" || (!anthropicConnected && creds.routingMode === "auto_failover"))) {
    activeBrainLabel = `Antigravity (${creds.antigravity.model})`;
  } else if (anthropicConnected && (creds.routingMode === "auto_failover" || creds.routingMode === "anthropic_first")) {
    activeBrainLabel = `Anthropic (${creds.model})`;
  } else if (omniConnected && (creds.routingMode === "omniroute_first" || !anthropicConnected)) {
    activeBrainLabel = `OmniRoute (${creds.omniroute.model})`;
  } else if (freeLlmConnected && (creds.routingMode === "freellmapi_first" || !anthropicConnected)) {
    activeBrainLabel = `FreeLLMAPI (${creds.freellmapi.model})`;
  } else if (antigravityConnected) {
    activeBrainLabel = `Antigravity (${creds.antigravity.model})`;
  } else if (freePoolReady) {
    activeBrainLabel = `Free AI Pool (${creds.freePoolProviders.join(" + ")})`;
  }

  return {
    connected: Boolean(antigravityConnected || anthropicConnected || omniConnected || freeLlmConnected || freePoolReady),
    antigravityConnected,
    antigravityTargets: ANTIGRAVITY_TARGETS,
    anthropicConnected,
    freePoolReady,
    freePoolProviders: creds.freePoolProviders,
    activeBrainLabel,
    source: antigravityConnected && (creds.routingMode === "antigravity_first" || !anthropicConnected)
      ? creds.antigravity.source
      : anthropicConnected
      ? creds.source
      : omniConnected
      ? "omniroute"
      : freeLlmConnected
      ? "freellmapi"
      : freePoolReady
      ? "free_env_pool"
      : "not_configured",
    keyHint: creds.keyHint,
    model: creds.model,
    routingMode: creds.routingMode,
    routingModes: ROUTING_MODES,
    gateways: {
      antigravity: {
        enabled: antigravityConnected,
        baseUrl: creds.antigravity.baseUrl,
        model: creds.antigravity.model,
        keyHint: creds.antigravity.keyHint,
        source: creds.antigravity.source,
        lastVerifiedAt: creds.antigravity.lastVerifiedAt,
        lastError: creds.antigravity.lastError,
      },
      omniroute: {
        enabled: creds.omniroute.enabled,
        baseUrl: creds.omniroute.baseUrl,
        model: creds.omniroute.model,
        keyHint: creds.omniroute.keyHint,
        source: creds.omniroute.source,
        lastVerifiedAt: creds.omniroute.lastVerifiedAt,
        lastError: creds.omniroute.lastError,
      },
      freellmapi: {
        enabled: creds.freellmapi.enabled,
        baseUrl: creds.freellmapi.baseUrl,
        model: creds.freellmapi.model,
        keyHint: creds.freellmapi.keyHint,
        source: creds.freellmapi.source,
        lastVerifiedAt: creds.freellmapi.lastVerifiedAt,
        lastError: creds.freellmapi.lastError,
      },
    },
    availableModels: CLAUDE_MODELS,
    lastVerifiedAt: creds.doc?.lastVerifiedAt || null,
    lastError: creds.doc?.lastError || "",
  };
}

async function callOpenAiCompatibleEndpoint({
  baseUrl,
  apiKey = "",
  model,
  systemPrompt,
  userPrompt,
  maxTokens = 3200,
  temperature = 0.65,
  timeoutMs = 35000,
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const chatRes = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          {
            role: "system",
            content: `${systemPrompt}\n\nCRITICAL: Return ONLY a valid JSON object. No markdown fences or prose outside JSON.`,
          },
          { role: "user", content: userPrompt },
        ],
      }),
    });

    if (chatRes.ok) {
      const json = await chatRes.json();
      const rawText = json?.choices?.[0]?.message?.content || "";
      const parsed = cleanJson(rawText);
      if (parsed) {
        return { data: parsed, usedModel: json?.model || model };
      }
      throw new Error("Gateway returned non-JSON response.");
    }

    // Fallback: try Anthropic /v1/messages wire endpoint on gateways that expose it
    if (chatRes.status === 404 || chatRes.status === 405) {
      const messagesBase = baseUrl.replace(/\/v1$/, "");
      const msgRes = await fetch(`${messagesBase}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "anthropic-version": "2023-06-01",
          ...(apiKey ? { "x-api-key": apiKey } : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: `${systemPrompt}\n\nCRITICAL: Return ONLY a valid JSON object.`,
          messages: [{ role: "user", content: userPrompt }],
        }),
      });
      if (msgRes.ok) {
        const mJson = await msgRes.json();
        const rawText = (mJson?.content || [])
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n");
        const parsed = cleanJson(rawText);
        if (parsed) return { data: parsed, usedModel: mJson?.model || model };
      }
    }

    const errText = await chatRes.text().catch(() => "");
    throw new Error(`HTTP ${chatRes.status}: ${errText.slice(0, 180)}`);
  } finally {
    clearTimeout(timer);
  }
}

async function callAntigravityGoogleAi({
  apiKey,
  model = "gemini-3-flash-preview",
  systemPrompt,
  userPrompt,
  maxTokens = 3200,
  temperature = 0.65,
  timeoutMs = 75000,
}) {
  if (!apiKey) throw new Error("Antigravity / Gemini API key is required.");
  const chosen = String(model || "gemini-3-flash-preview").trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // 1. Official Managed Antigravity Agent via Gemini Interactions API
    if (chosen.startsWith("antigravity")) {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          agent: chosen,
          environment: "remote",
          input: `${systemPrompt}\n\nCRITICAL: Return ONLY a valid JSON object. No markdown fences or extra prose.\n\n${userPrompt}`,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }
      const json = await res.json();
      const stepTexts = (json.steps || [])
        .filter((s) => s.type === "model_output")
        .flatMap((s) => (s.content || []).filter((c) => c.text).map((c) => c.text));
      const outTexts = (json.outputs || []).filter((o) => o.text).map((o) => o.text);
      const rawText = [...stepTexts, ...outTexts].join("\n").trim();
      const parsed = cleanJson(rawText);
      if (!parsed) throw new Error("Antigravity Interactions API returned non-JSON output.");
      return { data: parsed, usedModel: chosen };
    }

    // 2. Gemini Developer API (Fast JSON mode using the same Google AI / Antigravity key)
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosen)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: `${systemPrompt}\n\nCRITICAL: Return ONLY a valid JSON object.` }],
          },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: Math.max(Number(maxTokens) || 1024, 1024),
            responseMimeType: "application/json",
          },
        }),
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const json = await res.json();
    const rawText = (json?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join("\n");
    const parsed = cleanJson(rawText);
    if (!parsed) throw new Error("Gemini API returned non-JSON output.");
    return { data: parsed, usedModel: chosen };
  } finally {
    clearTimeout(timer);
  }
}

export async function saveAndVerifyGateway({
  provider,
  baseUrl,
  apiKey = "",
  model,
  enabled = true,
}) {
  if (!["antigravity", "omniroute", "freellmapi"].includes(provider)) {
    throw new Error("Provider must be 'antigravity', 'omniroute', or 'freellmapi'.");
  }
  const doc = await getConfigDoc();
  if (!doc.gateways) doc.gateways = {};
  const existingKey = decryptKey(doc.gateways[provider]?.encryptedApiKey);

  if (provider === "antigravity") {
    const envFallback = hasUsableEnv("ANTIGRAVITY_API_KEY")
      ? process.env.ANTIGRAVITY_API_KEY.trim()
      : hasUsableEnv("GEMINI_API_KEY")
      ? process.env.GEMINI_API_KEY.trim()
      : "";
    const resolvedKey = String(apiKey || "").trim() || existingKey || envFallback;
    const chosenModel = String(model || DEFAULT_GATEWAY_MODELS.antigravity).trim();
    if (enabled && !resolvedKey) {
      throw new Error("Provide a Google AI Studio / Antigravity API key (AIza...) or set GEMINI_API_KEY in backend .env.");
    }
    if (enabled) {
      try {
        await callAntigravityGoogleAi({
          apiKey: resolvedKey,
          model: chosenModel,
          systemPrompt: "Respond with JSON.",
          userPrompt: 'Return ONLY {"status":"ok"}',
          maxTokens: 1024,
          temperature: 0,
          timeoutMs: chosenModel.startsWith("antigravity") ? 75000 : 35000,
        });
      } catch (err) {
        doc.gateways.antigravity = {
          ...(doc.gateways.antigravity || {}),
          baseUrl: DEFAULT_GATEWAY_URLS.antigravity,
          model: chosenModel,
          lastError: err.message || "Antigravity verification failed",
        };
        await doc.save();
        throw new Error(`Antigravity verification failed: ${err.message}`);
      }
    }
    doc.gateways.antigravity = {
      enabled: Boolean(enabled),
      baseUrl: DEFAULT_GATEWAY_URLS.antigravity,
      encryptedApiKey: String(apiKey || "").trim()
        ? encryptKey(String(apiKey).trim())
        : (doc.gateways.antigravity?.encryptedApiKey || ""),
      keyHint: maskKey(resolvedKey),
      model: chosenModel,
      lastVerifiedAt: enabled ? new Date() : doc.gateways.antigravity?.lastVerifiedAt || null,
      lastError: "",
    };
    if (enabled && doc.routingMode === "auto_failover") {
      doc.routingMode = "antigravity_first";
    }
    await doc.save();
    return getClaudeStatus();
  }

  const normalizedUrl = normalizeGatewayBaseUrl(baseUrl, DEFAULT_GATEWAY_URLS[provider]);
  const chosenModel = String(model || DEFAULT_GATEWAY_MODELS[provider]).trim();
  const resolvedKey = String(apiKey || "").trim() || existingKey;

  if (enabled) {
    try {
      await callOpenAiCompatibleEndpoint({
        baseUrl: normalizedUrl,
        apiKey: resolvedKey,
        model: chosenModel,
        systemPrompt: "Respond with JSON.",
        userPrompt: 'Return ONLY {"status":"ok"}',
        maxTokens: 48,
        temperature: 0,
        timeoutMs: 12000,
      });
    } catch (err) {
      doc.gateways[provider] = {
        ...(doc.gateways[provider] || {}),
        baseUrl: normalizedUrl,
        model: chosenModel,
        lastError: err.message || "Gateway verification failed",
      };
      await doc.save();
      throw new Error(
        `Could not reach ${provider} at ${normalizedUrl} (${err.message}). Make sure the local ${provider} server is running and the key/model is valid.`
      );
    }
  }

  doc.gateways[provider] = {
    enabled: Boolean(enabled),
    baseUrl: normalizedUrl,
    encryptedApiKey: resolvedKey ? encryptKey(resolvedKey) : "",
    keyHint: resolvedKey ? maskKey(resolvedKey) : "",
    model: chosenModel,
    lastVerifiedAt: enabled ? new Date() : doc.gateways[provider]?.lastVerifiedAt || null,
    lastError: "",
  };
  await doc.save();
  return getClaudeStatus();
}

export async function disconnectGateway(provider) {
  if (!["antigravity", "omniroute", "freellmapi"].includes(provider)) {
    throw new Error("Invalid gateway provider.");
  }
  const doc = await getConfigDoc();
  if (!doc.gateways) doc.gateways = {};
  doc.gateways[provider] = {
    enabled: false,
    baseUrl: DEFAULT_GATEWAY_URLS[provider],
    encryptedApiKey: "",
    keyHint: "",
    model: DEFAULT_GATEWAY_MODELS[provider],
    lastVerifiedAt: null,
    lastError: "",
  };
  if (provider === "antigravity" && doc.routingMode === "antigravity_first") {
    doc.routingMode = "auto_failover";
  }
  await doc.save();
  return getClaudeStatus();
}

export async function updateRoutingMode(routingMode) {
  const valid = ROUTING_MODES.map((m) => m.id);
  if (!valid.includes(routingMode)) {
    throw new Error(`Invalid routingMode. Allowed: ${valid.join(", ")}`);
  }
  const doc = await getConfigDoc();
  doc.routingMode = routingMode;
  await doc.save();
  return getClaudeStatus();
}

export async function probeLocalGateways({ omnirouteBaseUrl, freellmapiBaseUrl } = {}) {
  const creds = await resolveClaudeCredentials();
  const targets = [
    {
      provider: "omniroute",
      baseUrl: omnirouteBaseUrl || creds.omniroute.baseUrl || DEFAULT_GATEWAY_URLS.omniroute,
      apiKey: creds.omniroute.apiKey,
    },
    {
      provider: "freellmapi",
      baseUrl: freellmapiBaseUrl || creds.freellmapi.baseUrl || DEFAULT_GATEWAY_URLS.freellmapi,
      apiKey: creds.freellmapi.apiKey,
    },
  ];

  const results = {};
  await Promise.all(
    targets.map(async (t) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const cleanBase = normalizeGatewayBaseUrl(t.baseUrl, DEFAULT_GATEWAY_URLS[t.provider]);
        const headers = t.apiKey ? { Authorization: `Bearer ${t.apiKey}` } : {};
        const res = await fetch(`${cleanBase}/models`, { headers, signal: controller.signal });
        let models = [];
        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          models = (json?.data || json?.models || []).map((m) => m.id || m.name || String(m)).slice(0, 15);
        }
        results[t.provider] = {
          reachable: res.status < 500,
          status: res.status,
          baseUrl: cleanBase,
          models,
        };
      } catch (err) {
        results[t.provider] = {
          reachable: false,
          status: 0,
          baseUrl: t.baseUrl,
          models: [],
          error: err.name === "AbortError" ? "Not listening locally (timeout)" : err.message,
        };
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return results;
}

export async function saveAndVerifyClaudeKey({ apiKey, model }) {
  const cleanKey = String(apiKey || "").trim();
  const chosenModel = model || CLAUDE_MODELS[0].id;
  if (!cleanKey) {
    throw new Error("Anthropic Claude API key is required.");
  }

  const client = new Anthropic({ apiKey: cleanKey });
  try {
    await client.messages.create({
      model: chosenModel,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with OK." }],
    });
  } catch (err) {
    const doc = await getConfigDoc();
    doc.lastError = err.message || "Claude verification failed";
    await doc.save();
    throw new Error(`Claude API verification failed: ${err.message}`);
  }

  const doc = await getConfigDoc();
  doc.encryptedApiKey = encryptKey(cleanKey);
  doc.keyHint = maskKey(cleanKey);
  doc.defaultModel = chosenModel;
  doc.lastVerifiedAt = new Date();
  doc.lastError = "";
  await doc.save();

  return getClaudeStatus();
}

export async function updateClaudeModel(model) {
  if (!model) throw new Error("Model ID is required.");
  const doc = await getConfigDoc();
  doc.defaultModel = String(model).trim();
  await doc.save();
  return getClaudeStatus();
}

export async function disconnectClaudeKey() {
  const doc = await getConfigDoc();
  doc.encryptedApiKey = "";
  doc.keyHint = "";
  doc.lastVerifiedAt = null;
  doc.lastError = "";
  await doc.save();
  return getClaudeStatus();
}

function cleanJson(rawText = "") {
  if (!rawText) return null;
  let text = String(rawText).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  text = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    text = text.slice(start, end + 1);
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

/**
 * Core JSON execution engine with smart routing + quota-aware automatic failover:
 *  - Anthropic Direct (@anthropic-ai/sdk)
 *  - OmniRoute Gateway (localhost:20128/v1 or custom baseUrl)
 *  - FreeLLMAPI Gateway (localhost:3001/v1 or custom baseUrl)
 *  - Direct Free Developer Pool (Gemini 2.5 -> Groq -> OpenRouter :free)
 */
async function tryAnthropicDirect({ creds, model, systemPrompt, userPrompt, maxTokens, temperature }) {
  if (!creds.apiKey) return null;
  const client = new Anthropic({ apiKey: creds.apiKey });
  const targetModel = model || creds.model || CLAUDE_MODELS[0].id;
  try {
    const response = await client.messages.create({
      model: targetModel,
      max_tokens: maxTokens,
      temperature,
      system: `${systemPrompt}\n\nCRITICAL: Return ONLY a valid JSON object. No markdown fences or prose outside JSON.`,
      messages: [{ role: "user", content: userPrompt }],
    });

    const text = (response.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");

    const parsed = cleanJson(text);
    if (parsed) {
      return { data: parsed, provider: `claude:${targetModel}`, usedClaude: true, usedLiveAI: true };
    }
  } catch (err) {
    creds.doc.lastError = err.message || "Claude call failed";
    await creds.doc.save().catch(() => {});
  }
  return null;
}

async function tryGatewayTier({ gw, creds, systemPrompt, userPrompt, maxTokens, temperature }) {
  if (!gw?.enabled || !gw.baseUrl) return null;
  try {
    const { data, usedModel } = await callOpenAiCompatibleEndpoint({
      baseUrl: gw.baseUrl,
      apiKey: gw.apiKey,
      model: gw.model,
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature,
    });
    return {
      data,
      provider: `${gw.provider}:${usedModel || gw.model}`,
      usedClaude: false,
      usedGateway: true,
      usedLiveAI: true,
    };
  } catch (err) {
    if (creds.doc?.gateways?.[gw.provider]) {
      creds.doc.gateways[gw.provider].lastError = err.message || "Gateway call failed";
      await creds.doc.save().catch(() => {});
    }
    return null;
  }
}

async function tryDirectFreePool({ systemPrompt, userPrompt, maxTokens, temperature }) {
  // 1. Google Gemini Free/Dev Tier (2026 active models)
  if (hasUsableEnv("GEMINI_API_KEY")) {
    for (const gemModel of ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-3-flash-preview"]) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${gemModel}:generateContent?key=${process.env.GEMINI_API_KEY.trim()}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: `${systemPrompt}\n\nReturn ONLY a valid JSON object.` }] },
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              generationConfig: {
                temperature,
                maxOutputTokens: maxTokens,
                responseMimeType: "application/json",
              },
            }),
          }
        );
        if (res.ok) {
          const json = await res.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
          const parsed = cleanJson(text);
          if (parsed) {
            return { data: parsed, provider: `free_pool:gemini:${gemModel}`, usedClaude: false, usedLiveAI: true };
          }
        }
      } catch (_) {}
    }
  }

  // 2. Groq Fast Free Tier (2026 active models)
  if (hasUsableEnv("GROQ_API_KEY")) {
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY.trim() });
    for (const groqModel of ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]) {
      try {
        const completion = await groq.chat.completions.create({
          model: groqModel,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: `${systemPrompt}\n\nReturn ONLY a valid JSON object.` },
            { role: "user", content: userPrompt },
          ],
        });
        const parsed = cleanJson(completion.choices?.[0]?.message?.content || "");
        if (parsed) {
          return { data: parsed, provider: `free_pool:groq:${groqModel}`, usedClaude: false, usedLiveAI: true };
        }
      } catch (_) {}
    }
  }

  // 3. OpenRouter Free Models (2026 active :free endpoints)
  if (hasUsableEnv("OPENROUTER_API_KEY")) {
    for (const orModel of ["google/gemma-4-31b-it:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "openrouter/free"]) {
      try {
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.OPENROUTER_API_KEY.trim()}`,
            "Content-Type": "application/json",
            "X-Title": "Autonomous Growth Brain",
          },
          body: JSON.stringify({
            model: orModel,
            temperature,
            max_tokens: maxTokens,
            messages: [
              { role: "system", content: `${systemPrompt}\n\nReturn ONLY a valid JSON object.` },
              { role: "user", content: userPrompt },
            ],
          }),
        });
        if (res.ok) {
          const json = await res.json();
          const parsed = cleanJson(json?.choices?.[0]?.message?.content || "");
          if (parsed) {
            return { data: parsed, provider: `free_pool:openrouter:${orModel}`, usedClaude: false, usedLiveAI: true };
          }
        }
      } catch (_) {}
    }
  }

  return null;
}

async function tryAntigravityTier({ creds, systemPrompt, userPrompt, maxTokens, temperature }) {
  const ag = creds.antigravity;
  if (!ag?.enabled || !ag.apiKey) return null;
  try {
    const { data, usedModel } = await callAntigravityGoogleAi({
      apiKey: ag.apiKey,
      model: ag.model,
      systemPrompt,
      userPrompt,
      maxTokens,
      temperature,
    });
    return {
      data,
      provider: `antigravity:${usedModel || ag.model}`,
      usedClaude: false,
      usedGateway: true,
      usedLiveAI: true,
    };
  } catch (err) {
    if (creds.doc?.gateways?.antigravity) {
      creds.doc.gateways.antigravity.lastError = err.message || "Antigravity call failed";
      await creds.doc.save().catch(() => {});
    }
    return null;
  }
}

export async function runClaudeJson({
  systemPrompt,
  userPrompt,
  model,
  maxTokens = 3200,
  temperature = 0.65,
}) {
  const creds = await resolveClaudeCredentials();
  const mode = creds.routingMode || "auto_failover";

  const orderMap = {
    anthropic_first: ["anthropic", "antigravity", "omniroute", "freellmapi", "free_pool"],
    auto_failover: ["antigravity", "anthropic", "omniroute", "freellmapi", "free_pool"],
    antigravity_first: ["antigravity", "omniroute", "freellmapi", "anthropic", "free_pool"],
    omniroute_first: ["omniroute", "antigravity", "freellmapi", "anthropic", "free_pool"],
    freellmapi_first: ["freellmapi", "antigravity", "omniroute", "anthropic", "free_pool"],
  };
  const order = orderMap[mode] || orderMap.auto_failover;

  for (const step of order) {
    if (step === "antigravity") {
      const res = await tryAntigravityTier({ creds, systemPrompt, userPrompt, maxTokens, temperature });
      if (res) return res;
    } else if (step === "anthropic") {
      const res = await tryAnthropicDirect({ creds, model, systemPrompt, userPrompt, maxTokens, temperature });
      if (res) return res;
    } else if (step === "omniroute") {
      const res = await tryGatewayTier({ gw: creds.omniroute, creds, systemPrompt, userPrompt, maxTokens, temperature });
      if (res) return res;
    } else if (step === "freellmapi") {
      const res = await tryGatewayTier({ gw: creds.freellmapi, creds, systemPrompt, userPrompt, maxTokens, temperature });
      if (res) return res;
    } else if (step === "free_pool") {
      const res = await tryDirectFreePool({ systemPrompt, userPrompt, maxTokens, temperature });
      if (res) return res;
    }
  }

  return { data: null, provider: "deterministic_scaffold", usedClaude: false, usedLiveAI: false };
}

/**
 * Analyzes audience likes, viral triggers, retention patterns, and reach strategy
 * for either YouTube or Instagram.
 */
export async function analyzeAudienceAndReach({
  platform = "youtube",
  niche = "",
  targetAudience = "",
  channelProfile = {},
  recentItems = [],
  competitorTrends = [],
  customGoal = "",
}) {
  const effectiveNiche = niche || "Creator has not locked a niche yet — suggest top high-RPM/high-virality options too";

  const systemPrompt = `You are an elite ${platform.toUpperCase()} Growth Strategist & Algorithm Architect (famous for scaling channels from 0 to 1M+ subscribers/followers).
You diagnose EXACTLY what content viewers like, why certain hooks/titles explode in browse/Shorts/Reels feeds, and engineer repeatable growth playbooks.`;

  const userPrompt = `Analyze this ${platform} creator account and build a comprehensive Audience Likes & Reach Intelligence Playbook.

NICHE: ${effectiveNiche}
TARGET AUDIENCE: ${targetAudience || "General high-retention viewers"}
CREATOR GOAL: ${customGoal || "Scale rapidly toward 1M+ subscribers/followers with high watch-time & shares"}
ACCOUNT SNAPSHOT: ${JSON.stringify(channelProfile || {})}
RECENT PUBLISHED CONTENT & METRICS: ${JSON.stringify((recentItems || []).slice(0, 15))}
TRENDING / COMPETITOR SIGNALS IN NICHE: ${JSON.stringify((competitorTrends || []).slice(0, 12))}

Return ONLY JSON matching this schema:
{
  "audienceLikesSummary": "2-3 crisp sentences explaining what viewers respond to most right now",
  "viralScoreBenchmark": 8.9,
  "reachDrivers": ["4 specific algorithm/retention triggers that maximize reach"],
  "avoidPatterns": ["3 patterns killing CTR, retention, or reach"],
  "recommendedFormats": [
    { "format": "YouTube Shorts / Reels / Long-form", "mixPercent": 60, "why": "reason" }
  ],
  "bestPostingScheduleIST": "e.g. Daily 6:00 PM IST + 12:00 PM IST Shorts",
  "recommendedSubNiches": ["3 high-growth sub-niches if creator wants to expand"],
  "nextWinningTopics": [
    {
      "topic": "Specific video/reel idea",
      "format": "${platform === "youtube" ? "short or long" : "reel"}",
      "hook": "Exact 3-second opening hook",
      "titleOrHeadline": "High-CTR title",
      "whyItWillBlowUp": "Psychological + algorithmic trigger",
      "predictedViralScore": 9.4
    }
  ]
}`;

  const result = await runClaudeJson({ systemPrompt, userPrompt, maxTokens: 2800, temperature: 0.6 });
  if (result.data) {
    return {
      ...result.data,
      provider: result.provider,
      usedClaude: result.usedClaude,
      usedLiveAI: result.usedLiveAI !== false,
    };
  }

  return {
    audienceLikesSummary: `Infrastructure ready for "${effectiveNiche}". Connect your Claude subscription key (ANTHROPIC_API_KEY) so Claude can deeply analyze real viewer retention, comment sentiment, and high-CTR viral gaps.`,
    viralScoreBenchmark: 8.5,
    reachDrivers: [
      "First 3-second curiosity gap + visual pattern interrupt",
      "High average percentage viewed (APV > 100% on Shorts via seamless loop)",
      "Comment-baiting open question pinned in comments",
      "Consistent daily upload cadence at peak IST evening hours",
    ],
    avoidPatterns: [
      "Slow 10-second intros before delivering the core payoff",
      "Generic titles without emotional curiosity or clear stakes",
      "Inconsistent niche switching without audience expectation alignment",
    ],
    recommendedFormats: [
      { format: platform === "youtube" ? "YouTube Shorts (9:16)" : "Instagram Reels (9:16)", mixPercent: 70, why: "Fastest subscriber/follower discovery funnel" },
      { format: platform === "youtube" ? "Deep-Dive Long Form (16:9)" : "Carousel / Story", mixPercent: 30, why: "Builds loyal community & high watch-time monetization" },
    ],
    bestPostingScheduleIST: "06:00 PM IST (Primary Peak) · 12:00 PM IST (Secondary)",
    recommendedSubNiches: [
      `${niche || "High-Growth"} Breakdowns & Case Studies`,
      `${niche || "Creator"} 60-Second Myth Busters`,
      `Behind-the-Scenes & Storytelling Hooks`,
    ],
    nextWinningTopics: [
      {
        topic: `The Hidden Truth Behind ${niche || "Viral Growth"} Nobody Talks About`,
        format: platform === "youtube" ? "short" : "reel",
        hook: "Stop scrolling — 99% of people get this completely wrong in the first 5 seconds.",
        titleOrHeadline: `Why 99% Fail at ${niche || "This"} (Do This Instead)`,
        whyItWillBlowUp: "Contrarian curiosity gap + immediate actionable payoff.",
        predictedViralScore: 9.1,
      },
    ],
    provider: result.provider,
    usedClaude: false,
  };
}

/**
 * Generates a complete A-to-Z YouTube Shorts or Long-Form production package.
 */
export async function generateYouTubeAutonomousPackage({
  niche = "",
  format = "short",
  topic = "",
  channelVoice = "High-energy, authoritative, story-driven, zero fluff",
  targetAudience = "Ambitious viewers seeking high-value insights & entertainment",
  recentVideos = [],
  trendSignals = [],
  playbook = null,
  customInstructions = "",
}) {
  const isShort = format === "short";
  const resolvedNiche = niche || "High-Growth Viral Storytelling & Insights";

  const systemPrompt = `You are Claude, acting as an autonomous A-to-Z YouTube Creative Director, Viral Scriptwriter, CTR Packaging Expert, and Growth Hacker.
You design complete YouTube ${isShort ? "Shorts (9:16, 30-55s, seamless loop)" : "Long-Form Videos (16:9, 8-12m, high AVD)"} engineered to hit massive browse/Shorts reach and convert viewers into subscribers.`;

  const userPrompt = `Create a complete production-ready YouTube ${isShort ? "Short" : "Long-Form Video"} package.

NICHE: ${resolvedNiche}
FORMAT: ${isShort ? "short (9:16 vertical, < 60s)" : "long (16:9 landscape)"}
CHANNEL VOICE: ${channelVoice}
TARGET AUDIENCE: ${targetAudience}
REQUESTED TOPIC (optional): ${topic || "Pick the single highest-viral-potential topic right now based on trends & playbook"}
CUSTOM INSTRUCTIONS: ${customInstructions || "None"}
RECENT CHANNEL VIDEOS (avoid repeating): ${JSON.stringify((recentVideos || []).slice(0, 10).map((v) => v.title))}
LIVE TREND SIGNALS: ${JSON.stringify((trendSignals || []).slice(0, 8))}
LATEST AUDIENCE PLAYBOOK: ${JSON.stringify(playbook || {})}

Return ONLY JSON matching this exact structure:
{
  "topic": "Core video topic",
  "title": "Primary high-CTR title (<= 70 chars)",
  "alternateTitles": ["Title variant B", "Title variant C"],
  "hook": "Exact spoken & visual 0-3 second hook",
  "overlayQuote": "Short punchy 8-16 word text for visual/Shorts overlay",
  "script": "Full word-for-word script with timestamps and [VISUAL] cues",
  "storyboard": [
    { "timestamp": "0:00-0:03", "visual": "Visual shot", "onScreenText": "Bold text", "audioCue": "SFX/Music cue" }
  ],
  "thumbnailConcept": "Exact visual composition & emotion for thumbnail",
  "thumbnailText": "2-4 bold words for thumbnail",
  "description": "SEO-optimized YouTube description with hook + CTA",
  "tags": ["10-15 comma-clean YouTube SEO tags"],
  "hashtags": ["#Shorts", "#tag2", "#tag3"],
  "pinnedComment": "Engagement-trigger question for viewers to comment on",
  "viralScore": 9.3,
  "audienceTrigger": "Curiosity Gap / Shock / Identity / Aspiration",
  "claudeRationale": "Why this exact packaging + script maximizes CTR & retention"
}`;

  const result = await runClaudeJson({ systemPrompt, userPrompt, maxTokens: 3500, temperature: 0.72 });
  if (result.data) {
    return {
      ...result.data,
      provider: result.provider,
      usedClaude: result.usedClaude,
      usedLiveAI: result.usedLiveAI !== false,
    };
  }

  const fallbackTopic = topic || `${resolvedNiche}: The 3-Second Shift That Changes Everything`;
  return {
    topic: fallbackTopic,
    title: isShort ? `${fallbackTopic.slice(0, 56)} #Shorts` : `${fallbackTopic.slice(0, 65)}`,
    alternateTitles: [
      `Nobody Tells You This About ${resolvedNiche}`,
      `I Tested ${resolvedNiche} Strategy — Here's What Happened`,
    ],
    hook: "Wait — before you skip, this one mistake costs 90% of beginners their reach.",
    overlayQuote: "CONSISTENCY + SMART HOOKS = UNSTOPPABLE REACH.",
    script: isShort
      ? `[0:00-0:03] HOOK: "Wait — before you skip, this one shift in ${resolvedNiche} changes everything."\n[0:03-0:18] SETUP: Show the exact problem most viewers face daily.\n[0:18-0:42] PAYOFF: Break down the 3-step solution with fast visual cuts every 2.5 seconds.\n[0:42-0:52] LOOP CTA: "And that's why when you start tomorrow..." (loops back to 0:00).`
      : `[0:00-0:30] HOOK & STAKES: Open directly inside the result/conflict.\n[0:30-03:00] ACT 1: Why conventional advice fails.\n[03:00-07:30] ACT 2: Step-by-step framework with real proof.\n[07:30-09:30] ACT 3: Actionable blueprint & subscriber CTA.`,
    storyboard: [
      { timestamp: "0:00-0:03", visual: "High-contrast bold kinetic caption + zoom-in", onScreenText: "90% GET THIS WRONG", audioCue: "Sub-bass drop + whoosh" },
      { timestamp: "0:03-0:25", visual: "Fast-paced B-roll / visual breakdown", onScreenText: "THE REAL SECRET", audioCue: "Driving motivational beat" },
      { timestamp: "0:25-0:45", visual: "Proof & clean summary card", onScreenText: "TRY THIS TODAY", audioCue: "Rising synth swell" },
    ],
    thumbnailConcept: "Split contrast: red failure side vs glowing emerald breakthrough with bold arrow.",
    thumbnailText: "STOP DOING THIS",
    description: `${fallbackTopic}\n\nSubscribe for daily high-impact breakthroughs in ${resolvedNiche}.\n\n#${resolvedNiche.replace(/[^a-zA-Z0-9]/g, "")} #YouTubeGrowth`,
    tags: [resolvedNiche, "viral strategy", "youtube growth", "trending", isShort ? "shorts" : "tutorial"],
    hashtags: isShort ? ["#Shorts", "#Trending", "#Viral"] : ["#YouTube", "#DeepDive", "#Growth"],
    pinnedComment: "Which point surprised you most? Drop a number below! 👇",
    viralScore: 8.6,
    audienceTrigger: "Curiosity Gap + Immediate Utility",
    claudeRationale: "Preview scaffold generated; connect your Claude subscription key for full Claude-engineered scripts & niche research.",
    provider: result.provider,
    usedClaude: false,
  };
}

/**
 * Generates Claude-crafted viral Instagram Reel/Post strategy, quote, hook, caption & hashtags.
 */
export async function generateInstagramClaudePackage({
  niche = "",
  targetAudience = "",
  brandVoice = "",
  contentPillars = [],
  recentPosts = [],
  playbook = null,
  topicHint = "",
  mediaType = "reel",
}) {
  const resolvedNiche = niche || "High-Impact Motivation & Storytelling";
  const systemPrompt = `You are Claude, acting as an autonomous Instagram Growth Architect scaling accounts to 1M+ followers through viral Reels, high-save carousels, and shareable hooks.`;

  const userPrompt = `Generate a high-reach Instagram ${mediaType} package.

NICHE: ${resolvedNiche}
TARGET AUDIENCE: ${targetAudience || "Ambitious Instagram Reels viewers"}
BRAND VOICE: ${brandVoice || "Bold, crisp, emotional, share-worthy"}
CONTENT PILLARS: ${JSON.stringify(contentPillars || [])}
TOPIC HINT (optional): ${topicHint || "Pick the highest-performing viral angle right now"}
RECENT POSTS (do NOT repeat): ${JSON.stringify((recentPosts || []).slice(0, 12).map((p) => p.quote || p.topic))}
AUDIENCE PLAYBOOK: ${JSON.stringify(playbook || {})}

Return ONLY JSON:
{
  "topic": "Short punchy reel topic title",
  "hook": "First 2-second on-screen/caption hook",
  "quote": "Punchy 8-18 word visual quote/headline for 9:16 Reel overlay",
  "caption": "Scroll-stopping Instagram caption with line breaks, save CTA, and share trigger",
  "hashtags": ["#tag1", "#tag2", "...12 targeted niche+reach hashtags"],
  "visualDirection": "Exact visual / B-roll / image search query suggestion",
  "audioVibe": "Ideal audio mood/tempo",
  "pinnedComment": "First comment to spark replies",
  "viralScore": 9.2,
  "audienceTrigger": "Save / Share / Relatability trigger",
  "claudeRationale": "Why this will outperform baseline posts"
}`;

  const result = await runClaudeJson({ systemPrompt, userPrompt, maxTokens: 2000, temperature: 0.75 });
  if (result.data) {
    return {
      ...result.data,
      provider: result.provider,
      usedClaude: result.usedClaude,
      usedLiveAI: result.usedLiveAI !== false,
    };
  }

  return {
    topic: topicHint || `${resolvedNiche} Mindset`,
    hook: "Read this twice before you quit.",
    quote: "DISCIPLINE QUIETS THE NOISE. CONSISTENCY BUILDS THE EMPIRE.",
    caption: `🔥 ${topicHint || resolvedNiche}\n\nMost people overestimate what happens in a week and underestimate what happens when you refuse to miss a single day.\n\n📌 SAVE this reminder for when motivation fades.\n📤 SHARE this with someone building something big.`,
    hashtags: ["#Mindset", "#Consistency", "#ReelsInstagram", "#GrowthMindset", "#DailyMotivation", "#ViralReels"],
    visualDirection: `${resolvedNiche} cinematic dramatic portrait wallpaper`,
    audioVibe: "High-energy motivational beat",
    pinnedComment: "Drop a 🔥 if you're locked in today!",
    viralScore: 8.5,
    audienceTrigger: "Save & Story-Share Trigger",
    claudeRationale: "Preview scaffold generated; connect Claude subscription key for live Claude optimization.",
    provider: result.provider,
    usedClaude: false,
  };
}

export async function generateSmartCommentReply({
  platform = "youtube",
  commentText = "",
  contentTitle = "",
  brandVoice = "Warm, witty, encouraging, and community-focused",
}) {
  const result = await runClaudeJson({
    systemPrompt: `You reply to ${platform} viewer comments in a way that feels 100% human, warm, and encourages another reply (boosting algorithm signals).`,
    userPrompt: `CONTENT TITLE: ${contentTitle}\nBRAND VOICE: ${brandVoice}\nVIEWER COMMENT: "${commentText}"\n\nReturn ONLY JSON: { "reply": "short 1-2 sentence authentic reply" }`,
    maxTokens: 200,
    temperature: 0.7,
  });

  if (result.data?.reply) {
    return { reply: result.data.reply, provider: result.provider, usedClaude: result.usedClaude };
  }
  return {
    reply: "Appreciate you watching! 🙌 Which part hit hardest for you?",
    provider: result.provider,
    usedClaude: false,
  };
}

/**
 * Generates an original high-retention Dual-Platform (YouTube Shorts + Instagram Reels)
 * viral production package inspired by public patterns of a reference channel (e.g. @MrBeast).
 */
export async function generateDualPlatformViralPackage({
  niche = "",
  referenceChannel = "@MrBeast",
  referenceVideos = [],
  recentTopics = [],
  brandVoice = "High-energy, punchy, dramatic stakes, crystal clear visual storytelling",
  targetAudience = "Fast-scrolling Shorts & Reels viewers",
}) {
  const resolvedNiche = niche || "Extreme Curiosity Experiments, High-Stakes Challenges & Shocking Facts";
  const topRefs = (referenceVideos || []).slice(0, 10).map((v) => ({
    title: v.title,
    views: v.views || 0,
    tags: (v.tags || []).slice(0, 5),
  }));

  const systemPrompt = `You are an elite Viral Shorts & Reels Showrunner trained on the pacing mechanics of ${referenceChannel} (0-2s extreme curiosity hook, instant stakes, escalating visual beats every 4 seconds, and payoff loop).
CRITICAL: Never copy, plagiarize, or re-upload anyone else's footage. Engineer a 100% ORIGINAL high-retention 16-second vertical script & multi-scene visual storyboard in the creator's niche inspired by those structural viral mechanics.`;

  const userPrompt = `Create a synchronized 16-second 9:16 video package engineered to post simultaneously to YouTube Shorts & Instagram Reels.

NICHE: ${resolvedNiche}
REFERENCE CREATOR STYLE BENCHMARK: ${referenceChannel}
REFERENCE PUBLIC VIRAL TITLES/SIGNALS: ${JSON.stringify(topRefs)}
BRAND VOICE: ${brandVoice}
TARGET AUDIENCE: ${targetAudience}
RECENT TOPICS TO AVOID REPEATING: ${JSON.stringify((recentTopics || []).slice(0, 12))}

Return ONLY valid JSON:
{
  "topic": "Short punchy core concept",
  "title": "High-CTR YouTube Shorts title with #Shorts (<= 70 chars)",
  "hookBanner": "3-5 WORD TOP BADGE TEXT IN CAPS",
  "hook": "Exact 0-3s opening hook line",
  "overlayQuote": "Crisp 8-14 word punchline summary",
  "scenes": [
    { "startSec": 0, "endSec": 4, "onScreenText": "3-6 BOLD WORDS", "visualQuery": "dramatic stadium lights or hourglass closeup" },
    { "startSec": 4, "endSec": 8, "onScreenText": "ESCALATION BEAT", "visualQuery": "gold vault countdown neon" },
    { "startSec": 8, "endSec": 12, "onScreenText": "THE UNEXPECTED TWIST", "visualQuery": "mountain summit sunrise epic" },
    { "startSec": 12, "endSec": 16, "onScreenText": "COMMENT YOUR PICK", "visualQuery": "trophy arena crowd spotlight" }
  ],
  "script": "Full 16s timed voice/caption breakdown",
  "youtubeDescription": "High-CTR SEO YouTube Shorts description with CTA & relevant keywords",
  "youtubeTags": ["12-15 high-search-volume clean SEO tags without #"],
  "instagramCaption": "Scroll-stopping IG Reels caption with hook, line breaks, save CTA & share bait",
  "hashtags": ["#Shorts", "#Reels", "#Trending", "...10-14 high-reach mixed niche tags"],
  "thumbnailConcept": "Eye-catching split contrast frame description",
  "viralScore": 9.4,
  "audienceTrigger": "Curiosity Gap + Escalating Stakes",
  "whyThisGoesViral": "Brief explanation linking structure to viewer retention"
}`;

  const result = await runClaudeJson({ systemPrompt, userPrompt, maxTokens: 3200, temperature: 0.78 });
  if (result.data && Array.isArray(result.data.scenes) && result.data.scenes.length > 0) {
    return {
      ...result.data,
      provider: result.provider,
      usedClaude: result.usedClaude,
      usedLiveAI: result.usedLiveAI !== false,
    };
  }

  return {
    topic: `${resolvedNiche}: The 60-Second Experiment Nobody Expected`,
    title: `I Tested the 1% Rule for 30 Days — The Result Shocked Me #Shorts`,
    hookBanner: "HIGH STAKES TEST",
    hook: "Most people quit on Day 3 — here is what happens if you hold on.",
    overlayQuote: "ONE TINY SHIFT COMPOUNDS FASTER THAN PURE LUCK.",
    scenes: [
      { startSec: 0, endSec: 4, onScreenText: "99% QUIT RIGHT HERE", visualQuery: "hourglass dark dramatic lighting" },
      { startSec: 4, endSec: 8, onScreenText: "DAY 1 vs DAY 30 GAP", visualQuery: "runner night stadium track lights" },
      { startSec: 8, endSec: 12, onScreenText: "THE HIDDEN MULTIPLIER", visualQuery: "chess king spotlight dramatic" },
      { startSec: 12, endSec: 16, onScreenText: "WOULD YOU SURVIVE IT?", visualQuery: "mountain peak golden sunrise" },
    ],
    script: "[0-4s] Hook: 99% quit before momentum kicks in.\n[4-8s] Stakes: Compare Day 1 chaos to Day 30 precision.\n[8-12s] Twist: Consistency beats intensity every time.\n[12-16s] Loop CTA: Drop your score below.",
    youtubeDescription: `Why 99% stop too early — and the exact shift that turns average effort into massive results.\n\nSubscribe for daily high-impact Shorts!`,
    youtubeTags: ["viral experiment", "shorts", "mrbeast style", "challenge", "mindset", "motivation", "success habits", "growth", "curiosity"],
    instagramCaption: "🔥 99% stop on Day 3.\n\nWatch what actually happens when you push past the boring middle.\n\n📌 SAVE this & send to someone chasing a massive goal today.",
    hashtags: ["#Shorts", "#ReelsInstagram", "#ViralReels", "#Curiosity", "#Challenge", "#Motivation", "#GrowthMindset", "#TrendingNow"],
    thumbnailConcept: "High contrast neon yellow text over dark moody dramatic scene.",
    viralScore: 9.0,
    audienceTrigger: "Curiosity Gap + Stakes",
    whyThisGoesViral: "4-second visual pacing resets viewer attention repeatedly.",
    provider: result.provider,
    usedClaude: false,
    usedLiveAI: result.usedLiveAI !== false,
  };
}
