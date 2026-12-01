// =============================================================================
// Sprint v36a — Silent ESC/POS Thermal Printer & RJ11 Cash Drawer Engine
// Zero External Dependencies · 80mm & 58mm ESC/POS Byte Buffer Encoder
// WebBluetooth · WebUSB · Android RawBT Intent · Browser Print Fallback
// =============================================================================

import type { PosCompletedSalePayload } from './types';
import { formatPosInr, formatPosPaymentMethodLabel } from './types';

export type PosPrinterConnectionMode =
  | 'browser_print'
  | 'bluetooth_escpos'
  | 'usb_escpos'
  | 'rawbt_intent';

export type PosPaperWidth = '80mm' | '58mm';

export interface PosHardwareConfig {
  connectionMode: PosPrinterConnectionMode;
  paperWidth: PosPaperWidth;
  autoPrintReceipt: boolean;
  autoOpenDrawerOnCash: boolean;
  bluetoothDeviceName?: string | null;
  usbDeviceName?: string | null;
}

export const DEFAULT_POS_HARDWARE_CONFIG: PosHardwareConfig = {
  connectionMode: 'browser_print',
  paperWidth: '80mm',
  autoPrintReceipt: false,
  autoOpenDrawerOnCash: false,
  bluetoothDeviceName: null,
  usbDeviceName: null,
};

export const POS_HARDWARE_STORAGE_KEY = 'dd_pos_hardware_v1';

// In-memory active device references for WebBluetooth & WebUSB sessions
let activeBluetoothDevice: unknown = null;
let activeBluetoothCharacteristic: unknown = null;
let activeUsbDevice: unknown = null;
let activeUsbEndpointNumber: number | null = null;

// =============================================================================
// ESC/POS Command Byte Constants
// =============================================================================
const ESC = 0x1b;
const GS = 0x1d;

const CMD_INIT = [ESC, 0x40]; // ESC @
const CMD_ALIGN_LEFT = [ESC, 0x61, 0x00];
const CMD_ALIGN_CENTER = [ESC, 0x61, 0x01];
const CMD_ALIGN_RIGHT = [ESC, 0x61, 0x02];
const CMD_BOLD_ON = [ESC, 0x45, 0x01];
const CMD_BOLD_OFF = [ESC, 0x45, 0x00];
const CMD_DOUBLE_SIZE = [GS, 0x21, 0x11];
const CMD_DOUBLE_HEIGHT = [GS, 0x21, 0x01];
const CMD_NORMAL_SIZE = [GS, 0x21, 0x00];
const CMD_FEED_AND_CUT = [GS, 0x56, 0x42, 0x10]; // GS V 66 16 (Feed 16 units & partial cut)
const CMD_DRAWER_KICK = [ESC, 0x70, 0x00, 0x19, 0xfa]; // ESC p 0 25 250 (Pin 2, 50ms pulse, 500ms off)

// =============================================================================
// Hardware Configuration Persistence
// =============================================================================

export function getPosHardwareConfig(): PosHardwareConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_POS_HARDWARE_CONFIG };
  try {
    const raw = localStorage.getItem(POS_HARDWARE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_POS_HARDWARE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<PosHardwareConfig>;
    return {
      connectionMode: parsed.connectionMode || 'browser_print',
      paperWidth: parsed.paperWidth === '58mm' ? '58mm' : '80mm',
      autoPrintReceipt: Boolean(parsed.autoPrintReceipt),
      autoOpenDrawerOnCash: Boolean(parsed.autoOpenDrawerOnCash),
      bluetoothDeviceName: parsed.bluetoothDeviceName || null,
      usbDeviceName: parsed.usbDeviceName || null,
    };
  } catch {
    return { ...DEFAULT_POS_HARDWARE_CONFIG };
  }
}

export function savePosHardwareConfig(config: PosHardwareConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(POS_HARDWARE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Storage unavailable
  }
}

// =============================================================================
// ESC/POS Binary Buffer Builder
// =============================================================================

class EscPosBufferBuilder {
  private bytes: number[] = [];
  private encoder = new TextEncoder();

  addBytes(arr: number[]): this {
    for (let i = 0; i < arr.length; i++) {
      this.bytes.push(arr[i]);
    }
    return this;
  }

  addText(str: string): this {
    // Replace non-ASCII currency symbol with standard INR/Rs for raw thermal code pages
    const normalized = str
      .replace(/₹/g, 'Rs. ')
      .replace(/[^\x00-\x7F]/g, '');
    const encoded = this.encoder.encode(normalized);
    for (let i = 0; i < encoded.length; i++) {
      this.bytes.push(encoded[i]);
    }
    return this;
  }

  addLine(str: string = ''): this {
    this.addText(str);
    this.bytes.push(0x0a); // LF
    return this;
  }

  addFeed(lines: number = 1): this {
    for (let i = 0; i < lines; i++) {
      this.bytes.push(0x0a);
    }
    return this;
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

function padLine(
  left: string,
  right: string,
  totalWidth: number
): string {
  const cleanLeft = left.replace(/₹/g, 'Rs. ');
  const cleanRight = right.replace(/₹/g, 'Rs. ');
  const availableSpace = totalWidth - cleanRight.length;
  if (cleanLeft.length > availableSpace) {
    const truncatedLeft = cleanLeft.slice(0, Math.max(0, availableSpace - 1));
    return truncatedLeft + ' ' + cleanRight;
  }
  const spaces = Math.max(1, totalWidth - cleanLeft.length - cleanRight.length);
  return cleanLeft + ' '.repeat(spaces) + cleanRight;
}

/**
 * Builds standard ESC/POS byte sequence for an 80mm (48 chars) or 58mm (32 chars) receipt.
 */
export function generateEscposReceiptBytes(
  sale: PosCompletedSalePayload,
  config?: Partial<PosHardwareConfig>
): Uint8Array {
  const effectiveConfig = { ...getPosHardwareConfig(), ...config };
  const widthChars = effectiveConfig.paperWidth === '58mm' ? 32 : 48;
  const separator = '-'.repeat(widthChars);
  const doubleSeparator = '='.repeat(widthChars);

  const builder = new EscPosBufferBuilder();

  // 1. Initialize Printer
  builder.addBytes(CMD_INIT);

  // 2. Business Header (Centered & Bold)
  builder.addBytes(CMD_ALIGN_CENTER);
  builder.addBytes(CMD_BOLD_ON);
  if (effectiveConfig.paperWidth === '80mm') {
    builder.addBytes(CMD_DOUBLE_HEIGHT);
  }
  builder.addLine(sale.listing_title || 'DD oodle Counter POS');
  builder.addBytes(CMD_NORMAL_SIZE);
  builder.addBytes(CMD_BOLD_OFF);

  if (sale.listing_locality) {
    builder.addLine(sale.listing_locality);
  }
  if (sale.listing_phone) {
    builder.addLine(`Phone: ${sale.listing_phone}`);
  }

  builder.addLine(separator);

  // 3. Receipt Metadata (Left-aligned)
  builder.addBytes(CMD_ALIGN_LEFT);
  builder.addLine(padLine(`Receipt: ${sale.receipt_code}`, '', widthChars).trim());

  const dateObj = new Date(sale.created_at || Date.now());
  const dateStr = dateObj.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = dateObj.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  builder.addLine(padLine(`Date: ${dateStr}`, timeStr, widthChars));

  if (sale.cashier_name) {
    builder.addLine(padLine(`Cashier: ${sale.cashier_name}`, '', widthChars).trim());
  }

  if (sale.customer_name) {
    const custPhone = sale.customer_phone ? ` (${sale.customer_phone})` : '';
    builder.addLine(`Cust: ${sale.customer_name}${custPhone}`);
  }

  if (sale.table_or_token_label || sale.dining_mode) {
    const diningLabel =
      sale.dining_mode === 'dine_in'
        ? 'Dine-In'
        : sale.dining_mode === 'takeaway'
          ? 'Takeaway'
          : '';
    const tokenLabel = sale.table_or_token_label
      ? sale.table_or_token_label
      : '';
    const combined = [diningLabel, tokenLabel].filter(Boolean).join(' · ');
    if (combined) {
      builder.addLine(padLine(`Dining: ${combined}`, '', widthChars).trim());
    }
  }

  builder.addLine(separator);

  // 4. Line Items Table
  builder.addBytes(CMD_BOLD_ON);
  builder.addLine(padLine('Item', 'Amount', widthChars));
  builder.addBytes(CMD_BOLD_OFF);
  builder.addLine(separator);

  for (const item of sale.items) {
    const unitPriceStr = formatPosInr(item.unit_price_inr);
    const lineTotalStr = formatPosInr(item.line_total_inr);
    const qtyLine = `  ${item.qty} x ${unitPriceStr}`;

    // Item Title line
    builder.addLine(item.title);
    // Sub-line with Qty x Rate on left, Line Total on right
    builder.addLine(padLine(qtyLine, lineTotalStr, widthChars));
  }

  builder.addLine(separator);

  // 5. Bill Summary & Taxes
  builder.addLine(
    padLine('Subtotal', formatPosInr(sale.subtotal_inr), widthChars)
  );

  if (sale.discount_inr > 0) {
    builder.addLine(
      padLine('Discount', `-${formatPosInr(sale.discount_inr)}`, widthChars)
    );
  }

  if (sale.tax_inr > 0) {
    builder.addLine(
      padLine('GST / Tax', `+${formatPosInr(sale.tax_inr)}`, widthChars)
    );
  }

  builder.addLine(doubleSeparator);

  // Grand Total (Bold & Larger)
  builder.addBytes(CMD_BOLD_ON);
  if (effectiveConfig.paperWidth === '80mm') {
    builder.addBytes(CMD_DOUBLE_HEIGHT);
  }
  builder.addLine(
    padLine('TOTAL DUE', formatPosInr(sale.total_inr), widthChars)
  );
  builder.addBytes(CMD_NORMAL_SIZE);
  builder.addBytes(CMD_BOLD_OFF);

  builder.addLine(doubleSeparator);

  // 6. Payment Tender Details
  builder.addLine(
    padLine(
      'Payment Mode',
      formatPosPaymentMethodLabel(sale.payment_method),
      widthChars
    )
  );

  if (sale.payment_method === 'cash') {
    builder.addLine(
      padLine(
        'Cash Tendered',
        formatPosInr(sale.cash_tendered_inr),
        widthChars
      )
    );
    if (sale.change_due_inr > 0) {
      builder.addBytes(CMD_BOLD_ON);
      builder.addLine(
        padLine('Change Returned', formatPosInr(sale.change_due_inr), widthChars)
      );
      builder.addBytes(CMD_BOLD_OFF);
    }
  } else if (sale.payment_method === 'split') {
    builder.addLine(
      padLine('Cash Portion', formatPosInr(sale.cash_net_inr), widthChars)
    );
    builder.addLine(
      padLine('UPI / Digital', formatPosInr(sale.digital_net_inr), widthChars)
    );
    if (sale.change_due_inr > 0) {
      builder.addLine(
        padLine('Change Returned', formatPosInr(sale.change_due_inr), widthChars)
      );
    }
  }

  if (sale.notes) {
    builder.addLine(separator);
    builder.addLine(`Note: ${sale.notes}`);
  }

  builder.addLine(separator);

  // 7. Footer
  builder.addBytes(CMD_ALIGN_CENTER);
  builder.addLine('Thank you for your visit!');
  builder.addLine('Powered by DD oodle · Local Super App');
  builder.addLine('www.printswiftlocal.com');

  // Feed 4 blank lines for paper tear clearance, then cut
  builder.addFeed(4);
  builder.addBytes(CMD_FEED_AND_CUT);

  // Kick drawer on cash sale if configured
  if (
    effectiveConfig.autoOpenDrawerOnCash &&
    (sale.payment_method === 'cash' ||
      (sale.payment_method === 'split' && sale.cash_net_inr > 0))
  ) {
    builder.addBytes(CMD_DRAWER_KICK);
  }

  return builder.toUint8Array();
}

/**
 * Returns raw ESC/POS bytes for kicking open an RJ11 solenoid cash drawer.
 */
export function generateDrawerKickBytes(): Uint8Array {
  const builder = new EscPosBufferBuilder();
  builder.addBytes(CMD_DRAWER_KICK);
  return builder.toUint8Array();
}

/**
 * Returns raw ESC/POS bytes for a short hardware test slip.
 */
export function generateEscposTestSlipBytes(
  paperWidth: PosPaperWidth = '80mm'
): Uint8Array {
  const widthChars = paperWidth === '58mm' ? 32 : 48;
  const separator = '-'.repeat(widthChars);

  const builder = new EscPosBufferBuilder();
  builder.addBytes(CMD_INIT);
  builder.addBytes(CMD_ALIGN_CENTER);
  builder.addBytes(CMD_BOLD_ON);
  builder.addLine('DD oodle POS Hardware Test');
  builder.addBytes(CMD_BOLD_OFF);
  builder.addLine(`Thermal Slip · ${paperWidth} (${widthChars} chars)`);
  builder.addLine(separator);
  builder.addBytes(CMD_ALIGN_LEFT);
  builder.addLine(`Status: Connection OK`);
  builder.addLine(`Time: ${new Date().toLocaleTimeString('en-IN')}`);
  builder.addLine(`RJ11 Cash Drawer: Supported`);
  builder.addLine(separator);
  builder.addBytes(CMD_ALIGN_CENTER);
  builder.addLine('Hardware Ready for Fast Billing!');
  builder.addFeed(3);
  builder.addBytes(CMD_FEED_AND_CUT);
  return builder.toUint8Array();
}

// =============================================================================
// Output Mode Dispatchers: WebBluetooth, WebUSB, Android RawBT, Browser Print
// =============================================================================

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Transmits ESC/POS byte buffer to Bluetooth thermal printer in safe <=512 byte chunks.
 */
async function sendToBluetoothPrinter(
  bytes: Uint8Array
): Promise<{ success: boolean; message: string }> {
  const nav = navigator as unknown as {
    bluetooth?: {
      requestDevice: (options: unknown) => Promise<unknown>;
    };
  };

  if (!nav.bluetooth) {
    throw new Error(
      'Web Bluetooth API is not supported in this browser. Please use Chrome on Android/Desktop or select Android RawBT mode.'
    );
  }

  let characteristic = activeBluetoothCharacteristic as {
    writeValueWithoutResponse?: (val: BufferSource) => Promise<void>;
    writeValue?: (val: BufferSource) => Promise<void>;
  } | null;

  if (!characteristic) {
    const device = (await nav.bluetooth.requestDevice({
      filters: [
        { services: ['000018f0-0000-1000-8000-00805f9b34fb'] },
        { services: ['e7810a71-73ae-499d-8c15-faa9aef0c3f2'] },
        { services: ['49535343-fe7d-4ae5-8fa9-9fafd205e455'] },
      ],
      optionalServices: [
        '000018f0-0000-1000-8000-00805f9b34fb',
        'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
        '49535343-fe7d-4ae5-8fa9-9fafd205e455',
        0x18f0,
      ],
      acceptAllDevices: false,
    })) as {
      name?: string;
      gatt?: {
        connect: () => Promise<{
          getPrimaryServices: () => Promise<
            Array<{
              getCharacteristics: () => Promise<
                Array<{
                  properties: { write?: boolean; writeWithoutResponse?: boolean };
                  writeValueWithoutResponse?: (val: BufferSource) => Promise<void>;
                  writeValue?: (val: BufferSource) => Promise<void>;
                }>
              >;
            }>
          >;
        }>;
      };
    };

    if (!device.gatt) {
      throw new Error('Device does not support Bluetooth GATT.');
    }

    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();

    for (const service of services) {
      const chars = await service.getCharacteristics();
      for (const char of chars) {
        if (char.properties.write || char.properties.writeWithoutResponse) {
          characteristic = char;
          break;
        }
      }
      if (characteristic) break;
    }

    if (!characteristic) {
      throw new Error('Could not find a writable Bluetooth print characteristic.');
    }

    activeBluetoothDevice = device;
    activeBluetoothCharacteristic = characteristic;

    // Persist device name in hardware config
    const current = getPosHardwareConfig();
    savePosHardwareConfig({
      ...current,
      bluetoothDeviceName: device.name || 'Bluetooth Thermal Printer',
    });
  }

  // Stream in 512-byte chunks to avoid buffer overflow on micro-controllers
  const CHUNK_SIZE = 512;
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk = bytes.slice(offset, offset + CHUNK_SIZE);
    if (characteristic.writeValueWithoutResponse) {
      await characteristic.writeValueWithoutResponse(chunk);
    } else if (characteristic.writeValue) {
      await characteristic.writeValue(chunk);
    }
    // Small yield for transmission stability
    await new Promise((res) => setTimeout(res, 20));
  }

  return { success: true, message: 'Printed via Bluetooth ESC/POS.' };
}

/**
 * Transmits ESC/POS byte buffer to USB thermal printer via WebUSB API.
 */
async function sendToUsbPrinter(
  bytes: Uint8Array
): Promise<{ success: boolean; message: string }> {
  const nav = navigator as unknown as {
    usb?: {
      requestDevice: (options: unknown) => Promise<unknown>;
      getDevices: () => Promise<unknown[]>;
    };
  };

  if (!nav.usb) {
    throw new Error(
      'WebUSB API is not supported in this browser. Please use Google Chrome or Microsoft Edge on Desktop/Android.'
    );
  }

  let device = activeUsbDevice as {
    opened?: boolean;
    productName?: string;
    open: () => Promise<void>;
    selectConfiguration: (n: number) => Promise<void>;
    claimInterface: (n: number) => Promise<void>;
    configuration?: {
      interfaces: Array<{
        interfaceNumber: number;
        alternate: {
          endpoints: Array<{
            direction: 'in' | 'out';
            endpointNumber: number;
          }>;
        };
      }>;
    };
    transferOut: (
      endpointNumber: number,
      data: BufferSource
    ) => Promise<{ status: string }>;
  } | null;

  let endpointNumber = activeUsbEndpointNumber;

  if (!device || !device.opened) {
    device = (await nav.usb.requestDevice({ filters: [] })) as typeof device;
    if (!device) throw new Error('No USB device selected.');

    await device.open();
    await device.selectConfiguration(1);

    const intf = device.configuration?.interfaces[0];
    if (!intf) throw new Error('Could not read USB printer interface.');

    await device.claimInterface(intf.interfaceNumber);

    const outEndpoint = intf.alternate.endpoints.find((ep) => ep.direction === 'out');
    if (!outEndpoint) {
      throw new Error('Could not find USB OUT data endpoint on printer.');
    }

    endpointNumber = outEndpoint.endpointNumber;
    activeUsbDevice = device;
    activeUsbEndpointNumber = endpointNumber;

    const current = getPosHardwareConfig();
    savePosHardwareConfig({
      ...current,
      usbDeviceName: device.productName || 'USB Thermal Printer',
    });
  }

  if (endpointNumber === null || endpointNumber === undefined) {
    throw new Error('Invalid USB OUT endpoint.');
  }

  await device.transferOut(endpointNumber, bytes as unknown as BufferSource);
  return { success: true, message: 'Printed via WebUSB ESC/POS.' };
}

/**
 * Triggers Android RawBT Print App via base64 intent URL.
 */
function sendToAndroidRawBt(
  bytes: Uint8Array
): { success: boolean; message: string } {
  const b64 = uint8ArrayToBase64(bytes);
  const rawBtUrl = `rawbt:base64,${b64}`;

  if (typeof window !== 'undefined') {
    // Open through hidden iframe or anchor to avoid window navigation loss
    const anchor = document.createElement('a');
    anchor.href = rawBtUrl;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
      document.body.removeChild(anchor);
    }, 1000);
  }

  return { success: true, message: 'Dispatched to Android RawBT Printer service.' };
}

/**
 * Triggers standard browser print dialog with @media print CSS isolation.
 */
function triggerBrowserPrint(): { success: boolean; message: string } {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { success: false, message: 'Window not available for printing.' };
  }
  document.body.dataset.posReceiptPrinting = 'true';
  const cleanup = () => {
    delete document.body.dataset.posReceiptPrinting;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  return { success: true, message: 'Browser print sheet opened.' };
}

// =============================================================================
// Public Print & Hardware Action API
// =============================================================================

/**
 * High-level receipt printing function respecting configured connection mode.
 */
export async function printEscposReceipt(
  sale: PosCompletedSalePayload,
  configOverride?: Partial<PosHardwareConfig>
): Promise<{ success: boolean; message: string }> {
  const config = { ...getPosHardwareConfig(), ...configOverride };
  const bytes = generateEscposReceiptBytes(sale, config);

  switch (config.connectionMode) {
    case 'bluetooth_escpos':
      return await sendToBluetoothPrinter(bytes);

    case 'usb_escpos':
      return await sendToUsbPrinter(bytes);

    case 'rawbt_intent':
      return sendToAndroidRawBt(bytes);

    case 'browser_print':
    default:
      return triggerBrowserPrint();
  }
}

/**
 * High-level function to trigger RJ11 cash drawer kick.
 */
export async function kickCashDrawer(
  configOverride?: Partial<PosHardwareConfig>
): Promise<{ success: boolean; message: string }> {
  const config = { ...getPosHardwareConfig(), ...configOverride };
  const bytes = generateDrawerKickBytes();

  switch (config.connectionMode) {
    case 'bluetooth_escpos':
      return await sendToBluetoothPrinter(bytes);

    case 'usb_escpos':
      return await sendToUsbPrinter(bytes);

    case 'rawbt_intent':
      return sendToAndroidRawBt(bytes);

    case 'browser_print':
    default:
      return {
        success: false,
        message:
          'RJ11 cash drawer kick requires Bluetooth ESC/POS, USB ESC/POS, or Android RawBT mode.',
      };
  }
}

/**
 * Prints a test voucher slip to verify hardware connection.
 */
export async function printEscposTestSlip(
  configOverride?: Partial<PosHardwareConfig>
): Promise<{ success: boolean; message: string }> {
  const config = { ...getPosHardwareConfig(), ...configOverride };
  const bytes = generateEscposTestSlipBytes(config.paperWidth);

  switch (config.connectionMode) {
    case 'bluetooth_escpos':
      return await sendToBluetoothPrinter(bytes);

    case 'usb_escpos':
      return await sendToUsbPrinter(bytes);

    case 'rawbt_intent':
      return sendToAndroidRawBt(bytes);

    case 'browser_print':
    default:
      return triggerBrowserPrint();
  }
}

/**
 * Disconnects any active WebBluetooth or WebUSB hardware sessions.
 */
export function disconnectPosHardware(): void {
  try {
    if (activeBluetoothDevice) {
      const dev = activeBluetoothDevice as { gatt?: { disconnect: () => void } };
      dev.gatt?.disconnect();
    }
  } catch {
    // Ignore cleanup error
  }
  try {
    if (activeUsbDevice) {
      const dev = activeUsbDevice as { close: () => Promise<void> };
      void dev.close().catch(() => {});
    }
  } catch {
    // Ignore cleanup error
  }
  activeBluetoothDevice = null;
  activeBluetoothCharacteristic = null;
  activeUsbDevice = null;
  activeUsbEndpointNumber = null;
}
