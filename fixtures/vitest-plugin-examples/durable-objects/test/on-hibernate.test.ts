import { evictAllDurableObjects, evictDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { it } from "vitest";

it("runs [onHibernate] on targeted eviction and preserves read-once semantics", async ({
	expect,
}) => {
	const id = exports.CheckpointDurableObject.idFromName(
		`on-hibernate-${crypto.randomUUID()}`
	);
	const stub = exports.CheckpointDurableObject.get(id);

	expect(await stub.increment(5)).toBe(5);
	await stub.replaceHook();

	await evictDurableObject(stub);

	expect(await stub.getState()).toEqual({
		saved: 5,
		reason: "inactive",
		replaced: false,
		pending: 0,
	});
});

it("runs [onHibernate] on bulk eviction", async ({ expect }) => {
	const id = exports.CheckpointDurableObject.idFromName(
		`on-hibernate-all-${crypto.randomUUID()}`
	);
	const stub = exports.CheckpointDurableObject.get(id);

	expect(await stub.increment(3)).toBe(3);

	await evictAllDurableObjects();

	expect(await stub.getState()).toEqual({
		saved: 3,
		reason: "inactive",
		replaced: false,
		pending: 0,
	});
});

it("preserves string onHibernate RPC method and evicts objects without [onHibernate]", async ({
	expect,
}) => {
	const checkpointStub = exports.CheckpointDurableObject.get(
		exports.CheckpointDurableObject.idFromName(
			`on-hibernate-rpc-${crypto.randomUUID()}`
		)
	);
	expect(await checkpointStub.onHibernate()).toBe("rpc-method");

	const counterStub = env.COUNTER.get(
		env.COUNTER.idFromName(`on-hibernate-plain-${crypto.randomUUID()}`)
	);
	expect(await (await counterStub.fetch("https://example.com/")).text()).toBe(
		"1"
	);
	await evictDurableObject(counterStub);
	expect(await (await counterStub.fetch("https://example.com/")).text()).toBe(
		"2"
	);
});

it("invokes [onHibernate] directly even when the hook shadows .call", async ({
	expect,
}) => {
	const id = exports.ShadowedCallDurableObject.idFromName(
		`on-hibernate-shadowed-call-${crypto.randomUUID()}`
	);
	const stub = exports.ShadowedCallDurableObject.get(id);

	expect(await stub.getReason()).toBeUndefined();
	await evictDurableObject(stub);
	expect(await stub.getReason()).toBe("inactive");
});
