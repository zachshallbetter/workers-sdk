import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineProject, mergeConfig } from "vitest/config";
import configShared from "../../../vitest.shared";

export default mergeConfig(
	configShared,
	defineProject({
		plugins: [
			cloudflareTest({
				config: true,
				miniflare: {
					compatibilityFlags: ["experimental"],
				},
			}),
		],
		test: {
			name: "@scoped/durable-objects-on-hibernate",
			include: ["test/on-hibernate.test.ts"],
		},
	})
);
