/**
 * Serial settings of the indicator's COM1 port, as the panel opens it.
 * Indicator side: F27 (data bits / parity), F28 (baud rate), F26 (device id),
 * F31 (1 = stream, 3 = answer on request).
 */

export const BAUD_RATES = [600, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200] as const;
export const DATA_BITS = [7, 8] as const;
export const STOP_BITS = [1, 2] as const;
export const PARITIES = ["none", "even", "odd"] as const;
export const FLOW_CONTROLS = ["none", "hardware"] as const;
export const REQUEST_MODES = ["stream", "request"] as const;

export type Parity = (typeof PARITIES)[number];
export type FlowControl = (typeof FLOW_CONTROLS)[number];
export type RequestMode = (typeof REQUEST_MODES)[number];

export type ScaleConnection = {
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: Parity;
  flowControl: FlowControl;
  /** `stream`: the indicator sends continuously. `request`: it answers when it receives its device id. */
  requestMode: RequestMode;
  /** Indicator device id (F26), 0–99. */
  deviceId: number;
};

/** Factory settings of the indicator: 9600 bps, 8 data bits, no parity, 1 stop bit, stream. */
export const DEFAULT_SCALE_CONNECTION: ScaleConnection = {
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: "none",
  flowControl: "none",
  requestMode: "stream",
  deviceId: 0,
};

export const MAX_DEVICE_ID = 99;

export function isValidConnection(c: ScaleConnection): boolean {
  return (
    (BAUD_RATES as readonly number[]).includes(c.baudRate) &&
    (DATA_BITS as readonly number[]).includes(c.dataBits) &&
    (STOP_BITS as readonly number[]).includes(c.stopBits) &&
    (PARITIES as readonly string[]).includes(c.parity) &&
    (FLOW_CONTROLS as readonly string[]).includes(c.flowControl) &&
    (REQUEST_MODES as readonly string[]).includes(c.requestMode) &&
    Number.isInteger(c.deviceId) &&
    c.deviceId >= 0 &&
    c.deviceId <= MAX_DEVICE_ID
  );
}

export function sameConnection(a: ScaleConnection, b: ScaleConnection): boolean {
  return (
    a.baudRate === b.baudRate &&
    a.dataBits === b.dataBits &&
    a.stopBits === b.stopBits &&
    a.parity === b.parity &&
    a.flowControl === b.flowControl &&
    a.requestMode === b.requestMode &&
    a.deviceId === b.deviceId
  );
}

/** In request mode the indicator answers one frame when it receives its device id as a single byte. */
export function requestBytes(deviceId: number): Uint8Array {
  return Uint8Array.of(deviceId & 0xff);
}
