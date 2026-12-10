import { productionRequest } from "../src/server/runtime.ts";

function dispatch(request: Request) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/dispatch") return productionRequest(request);

  const route = url.searchParams.get("crmRoute");
  if (!route || !/^[\w-]+(?:\/[\w-]+)+$/.test(route)) return Response.json({ error: "Route not found." }, { status: 404 });
  url.pathname = `/api/${route}`;
  url.searchParams.delete("crmRoute");
  return productionRequest(new Request(url, request));
}

export { dispatch as GET, dispatch as POST, dispatch as PATCH };
