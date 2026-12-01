const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

type AllauthError = {
  message?: string;
};

type ErrorPayload = {
  errors?: AllauthError[];
  detail?: string;
};

type RequestOptions = RequestInit & {
  acceptedStatuses?: number[];
};

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function csrfToken(): string | null {
  const cookie = document.cookie
    .split("; ")
    .find((part) => part.startsWith("csrftoken="));
  if (!cookie) {
    return null;
  }
  return decodeURIComponent(cookie.slice("csrftoken=".length));
}

function errorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) {
    return fallback;
  }
  const body = payload as ErrorPayload;
  if (typeof body.detail === "string") {
    return body.detail;
  }
  const messages = body.errors
    ?.map((error) => error.message)
    .filter((message): message is string => Boolean(message));
  return messages?.join(" ") || fallback;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ status: number; body: T }> {
  const { acceptedStatuses = [], ...requestOptions } = options;
  const method = (requestOptions.method ?? "GET").toUpperCase();
  const headers = new Headers(requestOptions.headers);
  headers.set("Accept", "application/json");

  const hasBody = requestOptions.body !== undefined;
  const isFormData =
    typeof FormData !== "undefined" && requestOptions.body instanceof FormData;
  if (hasBody && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const token = csrfToken();
    if (!token) {
      throw new Error(
        "The CSRF cookie is missing. Refresh the page and try again.",
      );
    }
    headers.set("X-CSRFToken", token);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...requestOptions,
    method,
    headers,
    credentials: "include",
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(response.status, "The server returned an invalid response.");
    }
  }

  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    throw new ApiError(
      response.status,
      errorMessage(body, `Request failed (${response.status}).`),
    );
  }

  return { status: response.status, body: body as T };
}
