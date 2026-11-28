import { useEffect } from "react";
import {
  getGetScaleConnectionQueryKey, useGetScaleConnection, type ScaleConnection as StoredConnection,
} from "@workspace/api-client-react";
import type { ScaleConnection } from "@workspace/scale";
import { useAuth } from "@/lib/auth";
import { scaleLink } from "@/lib/scale";

/** The port settings of a stored connection, without the confirmation fields. */
export function portSettings(c: StoredConnection): ScaleConnection {
  return {
    baudRate: c.baudRate,
    dataBits: c.dataBits,
    stopBits: c.stopBits,
    parity: c.parity,
    flowControl: c.flowControl,
    requestMode: c.requestMode,
    deviceId: c.deviceId,
  };
}

/**
 * The indicator connection as the server keeps it (settings + «connection
 * checked»). Every screen that takes a weight uses this hook: it also hands
 * the settings to the port, so the port opens as soon as they are known.
 */
export function useScaleConnection() {
  const { can } = useAuth();
  const q = useGetScaleConnection({
    query: { enabled: can("scale.view"), queryKey: getGetScaleConnectionQueryKey(), staleTime: 0 },
  });
  const data = q.data;
  useEffect(() => {
    if (data) scaleLink.configure(portSettings(data));
  }, [data]);
  return q;
}
