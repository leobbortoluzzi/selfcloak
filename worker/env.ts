// Keep runtime bindings explicit: Wrangler can infer literals and local secret names.
export type WorkerEnv = Omit<Env, 'SECRET' | 'SETUP_TOKEN'> & {
    SECRET?: string;
    SETUP_TOKEN?: string;
};
