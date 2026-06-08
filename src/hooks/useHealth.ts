import { usePromise } from "@raycast/utils";
import { checkHealth } from "../lib/health";

export function useHealth() {
  const { data: health, isLoading, revalidate } = usePromise(checkHealth);
  return { health, isLoading, revalidate };
}
