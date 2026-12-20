import { StudioFoundation } from "@/components/StudioFoundation";
import { getAppRuntimeConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const config = getAppRuntimeConfig();

  return (
    <StudioFoundation
      initialHealth={{
        ok: true,
        status: "ok",
        commit: config.commitSha,
        storageBackend: config.storageBackend,
        workerBackend: config.workerBackend,
        cronEnabled: config.cronEnabled,
        sandboxPersistent: config.sandboxPersistent,
      }}
    />
  );
}
