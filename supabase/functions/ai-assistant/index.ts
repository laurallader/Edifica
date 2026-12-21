import { createHandler } from './handler.mjs';

// Never expose these variables through VITE_* or the browser bundle.
Deno.serve(createHandler({ env: (name: string) => Deno.env.get(name) }));
