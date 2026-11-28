import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

const CUSTOM_DOMAINS = [
  "bondfamilyarkansas.com",
  "www.bondfamilyarkansas.com",
  "amberbond.com",
  "jimmiebond.com",
  "drewiebond.com",
  "rorybond.com",
  "thompsonbond.com",
];

export default defineRailway((ctx) => {
  const isProduction = ctx.environment === "production";

  // 5 GB fits both the Hobby (5 GB max) and Pro plans out of the box. Region is omitted so the
  // volume follows the service/workspace default. Raising sizeMB later is a non-destructive
  // resize; lowering it is destructive.
  const data = volume("bond-family-data", { sizeMB: 5120 });

  const app = service("bond-family-photos", {
    source: github("jbond80/family-site", { branch: "main" }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    // SQLite lives on one persistent volume, so this must stay at 1.
    replicas: 1,
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 5 },
    volumeMounts: { "/data": data },
    // Bare string domains default to port 8080; the Dockerfile listens on 3001. Custom domains
    // are production-only so preview/staging environments don't conflict.
    domains: isProduction ? CUSTOM_DOMAINS.map((domain) => ({ domain, port: 3001 })) : [],
    env: {
      NODE_ENV: "production",
      PORT: "3001",
      DATA_DIR: "/data",
      COOKIE_SECURE: "true",
      // Set on Railway (dashboard or `railway variables set`) before the first boot; preserve()
      // keeps the existing values so secrets are never committed to git.
      ADMIN_EMAIL: preserve(),
      ADMIN_PASSWORD: preserve(),
    },
  });

  return project("bond-family-photos", { resources: [app, data] });
});
