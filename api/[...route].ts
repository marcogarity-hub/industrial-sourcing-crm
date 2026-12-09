import { productionRequest } from "../src/server/runtime.ts";

export function GET(request: Request) { return productionRequest(request); }
export function POST(request: Request) { return productionRequest(request); }
export function PATCH(request: Request) { return productionRequest(request); }
