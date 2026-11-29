import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

export default defineRailway((ctx) => {
  // Custom domains are not declared here: Railway configuration cannot register new custom
  // domains. Add them in the Railway dashboard (service → Settings → Networking → Custom Domains,
  // target port 3001), then run `railway config pull` to import them into this file.

  // 5 GB fits both the Hobby (5 GB max) and Pro plans out of the box. The volume lives in iad
  // alongside the service. Raising sizeMB later is a non-destructive resize; lowering it is
  // destructive.
  const data = volume("bond-family-data", { region: "iad", sizeMB: 5120 });

  // The name must match the live Railway service so `railway config apply` updates it in place
  // instead of deleting it and creating a new one.
  const app = service("family-site", {
    source: github("jbond80/family-site", { branch: "main" }),
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 60,
    // SQLite lives on one persistent volume, so this must stay at one replica.
    replicas: { iad: 1 },
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 5 },
    volumeMounts: { "/data": data },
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

  return project(ctx.projectName ?? "family-site", { resources: [app, data] });
});
