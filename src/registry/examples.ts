import type { DeprecationRule } from "../types.ts";

/**
 * Illustrative patterns only. Their deadlines have not been verified.
 */
export const EXAMPLE_RULES: readonly DeprecationRule[] = [
  {
    id: "stripe-legacy-api-version",
    provider: "stripe",
    kind: "api_version",
    propertyName: "apiVersion",
    maxDeprecatedVersion: "2022-11-15",
    sunsetDate: "2025-12-31",
    replacement: "Update apiVersion to a current Stripe release (e.g. 2024-06-20 or newer)",
    message: "Legacy Stripe API version pinned on SDK client initialization.",
    referenceUrl: "https://docs.stripe.com/upgrades",
  },
  {
    id: "stripe-charges-source-arg",
    provider: "stripe",
    kind: "sdk_method_arg",
    methodChain: "charges.create",
    deprecatedArg: "source",
    sunsetDate: "2026-03-31",
    replacement: "Migrate from Charges + source to PaymentIntents with payment_method",
    message: "stripe.charges.create({ source }) relies on legacy Charges/Sources flow.",
    referenceUrl: "https://docs.stripe.com/payments/payment-intents/migration",
  },
  {
    id: "stripe-sources-create",
    provider: "stripe",
    kind: "string_pattern",
    pattern: "sources\\.create|stripe\\.sources\\b|/v1/sources\\b",
    sunsetDate: "2026-03-31",
    replacement: "Use PaymentMethods (/v1/payment_methods) and PaymentIntents",
    message: "Stripe Sources API reference detected.",
    referenceUrl: "https://docs.stripe.com/sources-deprecation",
  },
  {
    id: "meta-graph-legacy-versions",
    provider: "meta",
    kind: "string_pattern",
    pattern: "graph\\.facebook\\.com/v(1[5-9])\\.0\\b",
    sunsetDate: "2026-05-15",
    replacement: "Upgrade Meta Graph / WhatsApp Cloud API base URL to v21.0 or newer",
    message: "Legacy Meta Graph API version URL detected.",
    referenceUrl: "https://developers.facebook.com/docs/graph-api/changelog/",
  },
  {
    id: "shopify-legacy-rest-admin",
    provider: "shopify",
    kind: "string_pattern",
    pattern: "/admin/api/(2023-\\d{2}|2024-01|2024-04)(?:/|$)|/admin/api/[^/]+/products\\.json\\b",
    sunsetDate: "2026-04-01",
    replacement: "Migrate to current GraphQL Admin API (2025-01+ productSet / Product API)",
    message: "Deprecated Shopify REST Admin API version or /products.json endpoint detected.",
    referenceUrl: "https://shopify.dev/docs/api/admin-rest",
  },
  {
    id: "twilio-legacy-regional-domains",
    provider: "twilio",
    kind: "string_pattern",
    values: ["api.au1.twilio.com", "api.ie1.twilio.com"],
    sunsetDate: "2026-04-28",
    replacement: "Use global/current Twilio API edge domain (api.twilio.com)",
    message: "Deprecated Twilio regional API domain detected.",
    referenceUrl: "https://www.twilio.com/en-us/changelog",
  },
];
