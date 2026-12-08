import { onHibernate } from "cloudflare:durable-objects";
import { DurableObject } from "cloudflare:workers";

export class Counter extends DurableObject {
	count: number = 0;
	#webSocketMessages: string[] = [];

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		void ctx.blockConcurrencyWhile(async () => {
			this.count = (await ctx.storage.get("count")) ?? 0;
		});
	}

	increment(by = 1) {
		this.count += by;
		void this.ctx.storage.put("count", this.count);
	}

	fetch(request: Request) {
		const url = new URL(request.url);
		if (url.pathname === "/websocket-order") {
			const { 0: client, 1: server } = new WebSocketPair();
			this.ctx.acceptWebSocket(server);
			return new Response(null, { status: 101, webSocket: client });
		}
		if (url.pathname === "/websocket-order-log") {
			return Response.json(this.#webSocketMessages);
		}
		if (url.pathname === "/redirect") {
			return Response.redirect("https://example.com/redirected", 302);
		}
		this.increment();
		return new Response(this.count.toString());
	}

	alarm() {
		this.count = 0;
		void this.ctx.storage.put("count", this.count);
	}

	scheduleReset(afterMillis: number) {
		void this.ctx.storage.setAlarm(Date.now() + afterMillis);
	}

	webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
		const value =
			typeof message === "string" ? message : new TextDecoder().decode(message);
		this.#webSocketMessages.push(value);
		ws.send(value);
	}
}

export class SQLiteDurableObject extends DurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
	}
	fetch() {
		return new Response(this.ctx.storage.sql.databaseSize.toString());
	}
}

export class CheckpointDurableObject extends DurableObject {
	pending = 0;

	increment(by = 1) {
		this.pending += by;
		return this.pending;
	}

	replaceHook() {
		(this as unknown as Record<PropertyKey, unknown>)[onHibernate] =
			async () => {
				await this.ctx.storage.put("replaced", true);
			};
	}

	onHibernate() {
		return "rpc-method";
	}

	async getState() {
		return {
			saved: (await this.ctx.storage.get<number>("saved")) ?? 0,
			reason: await this.ctx.storage.get<string>("reason"),
			replaced: (await this.ctx.storage.get<boolean>("replaced")) ?? false,
			pending: this.pending,
		};
	}

	async [onHibernate](info: DurableObjectHibernationInfo) {
		const prev = (await this.ctx.storage.get<number>("saved")) ?? 0;
		await this.ctx.storage.put("saved", prev + this.pending);
		await this.ctx.storage.put("reason", info.reason);
	}
}

export class ShadowedCallDurableObject extends DurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const hook = Object.assign(
			async function (
				this: ShadowedCallDurableObject,
				info: DurableObjectHibernationInfo
			) {
				await this.ctx.storage.put("reason", info.reason);
			},
			{
				call() {
					throw new Error("should not invoke shadowed .call()");
				},
			}
		);
		(this as unknown as Record<PropertyKey, unknown>)[onHibernate] = hook;
	}

	async getReason() {
		return this.ctx.storage.get<string>("reason");
	}
}

export default <ExportedHandler<Env>>{
	fetch(request, env) {
		const { pathname } = new URL(request.url);
		if (pathname === "/sql") {
			const id = env.SQL.idFromName(pathname);
			const stub = env.SQL.get(id);
			return stub.fetch(request);
		}
		const id = env.COUNTER.idFromName(pathname);
		const stub = env.COUNTER.get(id);
		return stub.fetch(request);
	},
};
