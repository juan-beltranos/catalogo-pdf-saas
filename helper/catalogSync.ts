type SyncError = { message: string; code?: string };
type WriteResult = { error: SyncError | null; status?: number };

const messageOf = (cause: unknown): string => {
  if (cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string") return cause.message;
  return "No fue posible guardar los cambios. Inténtalo nuevamente.";
};

export const isNetworkError = (cause: unknown) =>
  /failed to fetch|networkerror|network request failed|network error|fetch failed|load failed/i.test(messageOf(cause));

export const syncErrorMessage = (cause: unknown): string => {
  if (isNetworkError(cause)) {
    return "No se pudo confirmar el guardado por un problema de conexión. Conserva el formulario abierto e intenta guardar otra vez. Si persiste, prueba un navegador actualizado o una conexión diferente.";
  }
  const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  if (code === "PGRST301" || code === "PGRST303" || /jwt expired|invalid jwt/i.test(messageOf(cause))) {
    return "Tu sesión expiró. Copia los cambios pendientes antes de volver a iniciar sesión.";
  }
  return messageOf(cause);
};

// Use only for assignments of fixed values, never increments or other non-idempotent writes.
// Recreate the query on each attempt: awaiting the same promise won't resend it.
export async function retryCatalogWrite(
  write: () => PromiseLike<WriteResult>,
  wait: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 350)),
): Promise<WriteResult> {
  for (let attempt = 0; ; attempt++) {
    let result: WriteResult;
    try {
      result = await write();
    } catch (cause) {
      result = { error: { message: messageOf(cause) } };
    }
    if (!result.error || !isNetworkError(result.error) || attempt >= 1) return result;
    await wait();
  }
}

// Omit unchanged images and other large values, and never rewrite ownership or IDs.
export function changedProductFields(previous: Record<string, unknown>, next: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(next).filter(([key, value]) =>
    key !== "id" && key !== "business_id" && JSON.stringify(value) !== JSON.stringify(previous[key]),
  ));
}
