import { readFile } from "node:fs/promises";
import { transform } from "esbuild";
import { Miniflare } from "miniflare";
import { expect, test } from "vitest";
import { useDispose } from "../../test-shared";

const SCRIPT = `
import { RpcTarget, WorkerEntrypoint } from "cloudflare:workers";
import makeBinding from "./wrapped-binding.js";

const released = [];

class BatchHandle extends RpcTarget {
	#id;

	constructor(id) {
		super();
		this.#id = id;
	}

	[Symbol.dispose]() {
		released.push(this.#id);
	}
}

class InstanceHandle extends RpcTarget {
	status() {
		return { status: "complete" };
	}
}

export class BatchBinding extends WorkerEntrypoint {
	createBatch(options) {
		const legacy = Array.isArray(options);
		const created = (legacy ? options : options.instances).map(({ id }) => ({ id, handle: new BatchHandle(id) }));
		return legacy ? created : { created, errors: [] };
	}

	get(id) {
		if (!released.includes(id)) {
			throw new Error("The batch RPC result still holds " + id);
		}
		return new InstanceHandle();
	}
}

export default {
	async fetch(request, _env, ctx) {
		const workflow = makeBinding({ binding: ctx.exports.BatchBinding });
		const options = [{ id: "first" }, { id: "second" }];
		const instances = new URL(request.url).pathname === "/array"
			? await workflow.createBatch(options)
			: (await workflow.createBatch({ instances: options })).created;
		return Response.json(await Promise.all(instances.map(async (instance) => ({
			id: instance.id,
			...await instance.status(),
		}))));
	},
};
`;

test.each(["array", "object"])(
	"releases %s-form batch handles before the returned instances are used",
	async (form) => {
		const wrapper = await readFile(
			new URL(
				"../../../src/workers/workflows/wrapped-binding.worker.ts",
				import.meta.url
			),
			"utf8"
		);
		const { code } = await transform(wrapper, {
			loader: "ts",
			format: "esm",
			target: "esnext",
		});
		const mf = new Miniflare({
			workers: [
				{
					config: {
						name: "batch-disposal",
						compatibilityDate: "2025-12-01",
						manifest: {
							mainModule: "index.js",
							modulesRoot: process.cwd(),
							modules: {
								"index.js": { type: "esm", contents: SCRIPT },
								"wrapped-binding.js": { type: "esm", contents: code },
							},
						},
					},
				},
			],
		});
		useDispose(mf);

		const response = await mf.dispatchFetch(`http://localhost/${form}`);
		const body = await response.text();
		expect(response.ok, body).toBe(true);
		expect(JSON.parse(body)).toEqual([
			{ id: "first", status: "complete" },
			{ id: "second", status: "complete" },
		]);
	}
);
