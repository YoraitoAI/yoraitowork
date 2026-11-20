import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { degrees, PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";

import icegateSpec from "../src/finance/layouts/icegate-bill-of-entry.json";
import { billOfEntryReadTool, documentReadLayoutTool, type BillOfEntry } from "../src/finance/operations";

// A synthetic bill of entry laid out like the ICEGATE assessed copy: labels and values at the positions the real form
// prints them. Every number, name and code here is made up.

type Row = Array<[number, string]>;
type Read = { billOfEntry: BillOfEntry; warnings: string[]; pages: number };

function draw(page: PDFPage, font: PDFFont, y: number, row: Row) {
  for (const [x, text] of row) page.drawText(text, { x, y, size: 7, font });
}

function header(page: PDFPage, font: PDFFont, be: { no: string; date: string; type: string; title: string; counts: [number, number] }) {
  draw(page, font, 753, [[316, "Port Code"], [380, "BE No"], [424, "BE Date"], [468, "BE Type"]]);
  draw(page, font, 744, [[316, "INXXX4"], [376, be.no], [420, be.date], [481, be.type]]);
  draw(page, font, 735, [[316, "IEC/Br"], [385, "0000000000/0"]]);
  draw(page, font, 726, [[315, "GSTIN/TYPE"], [396, "07AAAAA0000A1Z5/G"]]);
  draw(page, font, 717, [[315, "CB CODE"], [399, "AAAAA0000AAA001"]]);
  draw(page, font, 708, [[315, "TYPE"], [385, "INV"], [432, "ITEM"], [475, "CONT"]]);
  draw(page, font, 699, [[161, "PORT :"], [316, "Nos"], [390, String(be.counts[0])], [440, String(be.counts[1])], [484, "0"]]);
  draw(page, font, 690, [[108, be.title], [316, "PKG"], [387, "5"], [417, "G.WT"], [444, "(KGS)"], [474, "120.5"]]);
  // The watermark is printed turned across the page; it is not part of any row.
  page.drawText("ASSESSED COPY", { x: 150, y: 250, size: 40, font, rotate: degrees(40) });
}

function invoicePage(page: PDFPage, font: PDFFont, invoice: { serial: number; of: number; no: string; value: string; misc: string; av: string; withValuation: boolean }, items: Array<{ serial: number; description: string[]; price: string; qty: string; amount: string }>) {
  draw(page, font, 670, [[153, `PART - II - INVOICE & VALUATION DETAILS (Invoice ${invoice.serial} ${invoice.of} )`]]);
  draw(page, font, 650, [[65, "1.S.NO"], [98, "2.INVOICE NO. & DT."], [185, "3.PURCHASE ORDER NO & DT"], [337, "4.LC NO & DATE"], [451, "5.CONTRACT NO & DATE"]]);
  draw(page, font, 632, [[77, String(invoice.serial)], [118, invoice.no]]);
  draw(page, font, 623, [[115, "27-AUG-26"]]);
  let y = 609;
  if (invoice.withValuation) {
    draw(page, font, 488, [[62, "1.INV VALUE"], [114, "2.FREIGHT"], [159, "3.INSURANCE"], [227, "4.HSS."], [265, "5.LOADING"], [310, "6.COMMN"], [352, "7.PAY TERMS"], [446, "8.VALUATION METHOD"]]);
    draw(page, font, 474, [[72, invoice.value], [125, "12.5"], [178, ".16%"], [375, "DP"]]);
    draw(page, font, 465, [[64, "14.Cur"], [97, "INR"], [127, "EUR"]]);
    draw(page, font, 456, [[64, "15.Term"], [96, "FOB"]]);
    draw(page, font, 420, [[74, "7.COO"], [117, "8.R & LF"], [162, "9.OTH COST"], [219, "10.LD / ULD"], [275, "11.WS"], [316, "12.OTC"], [431, "13.MISC CHARGE"], [506, "14.ASS. VALUE"]]);
    draw(page, font, 407, [[456, invoice.misc], [520, invoice.av]]);
    y = 393;
  }
  draw(page, font, y, [[63, "1.S NO."], [115, "2.CTH"], [202, "3.DESCRIPTION"], [336, "4.UNIT PRICE"], [412, "5.QUANTITY"], [467, "6.UQC"], [534, "7.AMOUNT"]]);
  for (const item of items) {
    y -= 13;
    draw(page, font, y, [[77, String(item.serial)], [109, "90192090"], [158, item.description[0]!], [350, item.price], [426, item.qty], [473, "NOS"], [543, item.amount]]);
    for (const more of item.description.slice(1)) {
      y -= 9;
      draw(page, font, y, [[158, more]]);
    }
  }
  draw(page, font, 74, [[283, "GLOSSARY"]]);
}

type DutyBlock = { invoice: number; item: number; description: string[]; qty: string; av: string; total: string; bcd: string; igst: string; health: string };

function dutyBlock(page: PdfPageArg, top: number, block: DutyBlock) {
  const { page: p, font } = page;
  draw(p, font, top, [[65, "1.INVSNO"], [106, "2.ITEMSN"], [155, "3.CTH"], [202, "4.CETH"], [310, "5.ITEM DESCRIPTION"], [464, "6.FS"], [488, "7.PQ"]]);
  draw(p, font, top - 9, [[82, String(block.invoice)], [122, String(block.item)], [149, "90192090"], [196, "NOEXCISE"], [243, block.description[0]!], [470, "N"], [495, "N"]]);
  block.description.slice(1).forEach((more, index) => draw(p, font, top - 18 - index * 9, [[243, more]]));
  draw(p, font, top - 36, [[71, "11.UPI"], [110, "12.COO"], [149, "13.C.QTY"], [198, "14.C.UQC"], [243, "15.S.QTY"], [281, "16.S.UQC"]]);
  draw(p, font, top - 45, [[71, "95"], [118, "CN"], [162, block.qty], [208, "NOS"], [257, block.qty], [291, "NOS"]]);
  draw(p, font, top - 54, [[63, "23.PRODN"], [407, "29.ASSESS VALUE"], [501, "30. TOTAL DUTY"]]);
  draw(p, font, top - 63, [[81, "N"], [425, block.av], [519, block.total]]);
  draw(p, font, top - 72, [[64, "DUTY"], [111, "1. BCD"], [148, "2.CVD_05"], [204, "3.SWS"], [256, "4.SAD"], [309, "5.IGST"], [354, "6.G. CESS"], [409, "7.ADD"]]);
  draw(p, font, top - 81, [[64, "Notn No."], [200, "011/2018"], [306, "009/2025"]]);
  draw(p, font, top - 90, [[64, "Notn SNo."], [209, "56C"], [315, "I484"]]);
  draw(p, font, top - 99, [[64, "Rate"], [118, "7.5"], [214, "0"], [320, "5"]]);
  draw(p, font, top - 108, [[63, "Amount"], [110, block.bcd], [214, "0"], [310, block.igst]]);
  draw(p, font, top - 117, [[64, "Duty Fg"], [320, "0"]]);
  draw(p, font, top - 126, [[64, "DUTY"], [106, "1.SP EXD"], [147, "2.CHCESS"], [205, "3.TTA"], [254, "4.CESS"], [306, "5.CAIDC"]]);
  draw(p, font, top - 135, [[64, "Rate"], [164, "5"], [320, "0"]]);
  draw(p, font, top - 144, [[63, "Amount"], [152, block.health], [320, "0"]]);
}
type PdfPageArg = { page: PDFPage; font: PDFFont };

function dutyPage(doc: PDFDocument, font: PDFFont, be: Parameters<typeof header>[2], blocks: DutyBlock[]) {
  const page = doc.addPage([612, 792]);
  header(page, font, be);
  draw(page, font, 675, [[258, "PART - III - DUTIES"]]);
  blocks.forEach((block, index) => dutyBlock({ page, font }, 663 - index * 220, block));
}

const ITEM_A: DutyBlock = { invoice: 1, item: 3, description: ["SYN-100 Test mask size 3", "with valve"], qty: "100", av: "10000", total: "1812.5", bcd: "750", igst: "562.5", health: "500" };
const ITEM_B: DutyBlock = { invoice: 2, item: 7, description: ["SYN-200 Test tube"], qty: "50", av: "10000", total: "1812.5", bcd: "750", igst: "562.5", health: "500" };

async function exBond(options: { summaryDuty?: string } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const be = { no: "7000001", date: "05/09/2026", type: "X", title: "BILL OF ENTRY FOR EX-BOND BE", counts: [2, 2] as [number, number] };
  const first = doc.addPage([612, 792]);
  header(first, font, be);
  draw(first, font, 666, [[226, "PART - I - BILL OF ENTRY SUMMARY"]]);
  draw(first, font, 537, [[81, "1.BCD"], [134, "2.ACD"], [186, "3.SWS"], [233, "4.NCCD"], [281, "5.ADD"], [337, "6.CVD"], [410, "7.IGST"], [466, "8.G.CESS"], [509, "18.TOT.ASS VAL"]]);
  draw(first, font, 528, [[78, "1500"], [144, "0"], [196, "0"], [291, "0"], [347, "0"], [414, "1125"], [482, "0"], [527, "20000"]]);
  draw(first, font, 519, [[83, "9.SG"], [130, "10.SAED"], [183, "11.GSIA"], [235, "12.TTA"], [271, "13.HEALTH"], [319, "14.TOTAL DUTY"], [391, "15.INT"], [425, "16.PNLTY"], [470, "17.FINE"], [506, "19.TOT. AMOUNT"]]);
  draw(first, font, 510, [[338, options.summaryDuty ?? "3625"], [401, "0"], [441, "0"], [482, "0"], [529, options.summaryDuty ?? "3625"]]);
  draw(first, font, 488, [[74, "1.IGM NO"], [123, "2.IGM DATE"], [173, "3.INW DATE"], [227, "4.GIGMNO"], [272, "5.GIGMDT"], [319, "6.MAWB NO"], [378, "7.DATE"], [421, "8.HAWB NO"], [475, "9.DATE"], [516, "10.PKG"], [550, "11.GW"]]);
  draw(first, font, 474, [[77, "1234567"], [127, "01/09/2026"], [179, "01/09/2026"], [246, "0"], [318, "11122233344"], [375, "31/08/2026"], [428, "H000001"], [472, "30/08/2026"], [527, "5"], [551, "120.5"]]);
  draw(first, font, 407, [[70, "1.BOND NO."], [130, "2.PORT"], [173, "3.BOND CD"], [220, "4.DEBT AMT"], [272, "5.BG AMT"], [346, "1.SR NO"], [389, "2.CHALLAN NO"], [459, "3.PAID ON"], [510, "4.AMOUNT(Rs.)"]]);
  draw(first, font, 393, [[361, "1"], [397, "9000000001"], [529, "3625"]]);
  draw(first, font, 330, [[70, "1.WBE NO."], [131, "2.DATE"], [173, "3.WBE SITE"], [243, "4.WH CODE"], [349, "1.S.NO"], [404, "2.INVOICE NO"], [493, "3.INV. AMT"], [549, "4.CUR"]]);
  draw(first, font, 317, [[77, "6000001"], [127, "01/08/2026"], [183, "INXXX4"], [249, "WH0001"], [361, "1"], [412, "INV-0001"], [499, "9500"], [556, "INR"]]);
  draw(first, font, 308, [[360, "2"], [412, "INV-0002"], [499, "9400"], [556, "INR"]]);
  draw(first, font, 303, [[74, "1.EVENT"], [131, "2.DATE"], [181, "3.TIME"], [234, "EXCHANGE RATE"]]);
  draw(first, font, 290, [[63, "Submission"], [125, "05-SEP-26"], [186, "13:00"], [237, "1"], [244, "EUR=110.5INR"]]);
  draw(first, font, 222, [[63, "1.SNO"], [93, "2.LCL/"], [128, "3.TRUCK"]]);

  invoicePage(doc.addPage([612, 792]), font, { serial: 1, of: 2, no: "INV-0001", value: "9500", misc: "5", av: "10000", withValuation: true },
    [{ serial: 3, description: ["SYN-100 Test mask size 3", "with valve"], price: "95.000000", qty: "100.000000", amount: "9500.00" }]);
  header(doc.getPage(1), font, be);
  invoicePage(doc.addPage([612, 792]), font, { serial: 2, of: 2, no: "INV-0002", value: "9400", misc: "5", av: "10000", withValuation: true },
    [{ serial: 7, description: ["SYN-200 Test tube"], price: "188.000000", qty: "50.000000", amount: "9400.00" }]);
  header(doc.getPage(2), font, be);
  dutyPage(doc, font, be, [ITEM_A, ITEM_B]);
  return doc.save();
}

async function inBond(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const be = { no: "6000001", date: "01/08/2026", type: "W", title: "BILL OF ENTRY FOR WAREHOUSING", counts: [1, 3] as [number, number] };
  const first = doc.addPage([612, 792]);
  header(first, font, be);
  draw(first, font, 666, [[226, "PART - I - BILL OF ENTRY SUMMARY"]]);
  draw(first, font, 537, [[81, "1.BCD"], [186, "3.SWS"], [410, "7.IGST"], [509, "18.TOT.ASS VAL"]]);
  draw(first, font, 528, [[78, "2250"], [196, "0"], [414, "1688"], [527, "30000"]]);
  draw(first, font, 519, [[83, "9.SG"], [271, "13.HEALTH"], [319, "14.TOTAL DUTY"], [506, "19.TOT. AMOUNT"]]);
  draw(first, font, 510, [[338, "5438"], [529, "5438"]]);
  draw(first, font, 407, [[70, "1.BOND NO."], [130, "2.PORT"], [173, "3.BOND CD"], [220, "4.DEBT AMT"], [272, "5.BG AMT"], [346, "1.SR NO"], [389, "2.CHALLAN NO"], [459, "3.PAID ON"], [510, "4.AMOUNT(Rs.)"]]);
  draw(first, font, 393, [[70, "2000000001"], [133, "INXXX4"], [191, "EB"], [230, "1000000"], [291, "0"]]);
  draw(first, font, 330, [[70, "1.WBE NO."], [131, "2.DATE"], [173, "3.WBE SITE"], [243, "4.WH CODE"], [349, "1.S.NO"], [404, "2.INVOICE NO"], [493, "3.INV. AMT"], [549, "4.CUR"]]);
  draw(first, font, 317, [[249, "WH0001"], [361, "1"], [412, "INV-0009"], [499, "28500"], [556, "INR"]]);
  draw(first, font, 222, [[63, "1.SNO"], [93, "2.LCL/"]]);
  const items = [1, 2, 3].map((serial) => ({ serial, description: [`SYN-30${serial} Test item ${serial}`], price: "95.000000", qty: "100.000000", amount: "9500.00" }));
  // Invoice 1 runs over two pages; the second repeats the invoice heading but not the valuation.
  invoicePage(doc.addPage([612, 792]), font, { serial: 1, of: 1, no: "INV-0009", value: "28500", misc: "15", av: "30000", withValuation: true }, items.slice(0, 2));
  header(doc.getPage(1), font, be);
  invoicePage(doc.addPage([612, 792]), font, { serial: 1, of: 1, no: "INV-0009", value: "28500", misc: "15", av: "30000", withValuation: false }, items.slice(2));
  header(doc.getPage(2), font, be);
  const block = (item: number): DutyBlock => ({ ...ITEM_A, invoice: 1, item, description: [`SYN-30${item} Test item ${item}`] });
  dutyPage(doc, font, be, [block(1), block(2)]);
  dutyPage(doc, font, be, [block(3)]);
  return doc.save();
}

async function read(bytes: Uint8Array): Promise<Read> {
  const dir = mkdtempSync(join(tmpdir(), "yoraito-be-"));
  try {
    const path = join(dir, "be.pdf");
    writeFileSync(path, bytes);
    return await billOfEntryReadTool.run({ path }) as Read;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("document.bill_of_entry", () => {
  test("reads an ex-bond bill: header, summary, airway bill, warehouse BE, challan, invoices and duty by item", async () => {
    const { billOfEntry: be, warnings, pages } = await read(await exBond());
    expect(warnings).toEqual([]);
    expect(pages).toBe(4);
    expect(be).toMatchObject({
      beNo: "7000001", beDate: "05/09/2026", beType: "X", kind: "ex-bond", portCode: "INXXX4", iec: "0000000000/0",
      counts: { invoices: 2, items: 2, containers: 0 }, packages: 5, grossWeightKg: 120.5,
      summary: { bcd: 1500, sws: 0, igst: 1125, totalAssessableValue: 20000, totalDuty: 3625, totalAmount: 3625 },
      airwayBill: { igmNo: "1234567", igmDate: "01/09/2026", mawbNo: "11122233344", mawbDate: "31/08/2026", hawbNo: "H000001", hawbDate: "30/08/2026" },
      warehouse: { wbeNo: "6000001", wbeDate: "01/08/2026", wbeSite: "INXXX4", warehouseCode: "WH0001" },
      challans: [{ serial: 1, challanNo: "9000000001", amount: 3625 }],
      exchangeRates: [{ currency: "EUR", inr: 110.5 }],
      invoiceList: [{ serial: 1, invoiceNo: "INV-0001", amount: 9500, currency: "INR" }, { serial: 2, invoiceNo: "INV-0002", amount: 9400, currency: "INR" }],
      totals: { assessableValue: 20000, totalDuty: 3625, bcd: 1500, sws: 0, igst: 1125, healthCess: 1000 },
    });
    expect(be.bond).toBeUndefined();
    expect(be.invoices[0]).toMatchObject({ serial: 1, invoiceNo: "INV-0001", invoiceDate: "27-AUG-26", invoiceValue: 9500, currency: "INR", terms: "FOB", miscCharge: 5, assessableValue: 10000 });
    expect(be.invoices[0]!.items).toEqual([{ serial: 3, cth: "90192090", description: "SYN-100 Test mask size 3 with valve", unitPrice: 95, quantity: 100, unit: "NOS", amount: 9500 }]);
    expect(be.items.map((item) => [item.invoiceSerial, item.itemSerial, item.description, item.quantity, item.assessableValue, item.totalDuty, item.bcd, item.igst, item.healthCess])).toEqual([
      [1, 3, "SYN-100 Test mask size 3 with valve", 100, 10000, 1812.5, 750, 562.5, 500],
      [2, 7, "SYN-200 Test tube", 50, 10000, 1812.5, 750, 562.5, 500],
    ]);
    // Heads in printed order, with their notifications.
    expect(be.items[0]!.duties.map((duty) => duty.head)).toEqual(["BCD", "SWS", "IGST", "CHCESS"]);
    expect(be.items[0]!.duties.find((duty) => duty.head === "IGST")).toEqual({ head: "IGST", notification: "009/2025", notificationSerial: "I484", rate: 5, amount: 562.5, dutyForgone: 0 });
  });

  test("reads a warehousing bill with its bond, an invoice over two pages, and two items on one duty page", async () => {
    const { billOfEntry: be, warnings } = await read(await inBond());
    expect(warnings).toEqual([]);
    expect(be).toMatchObject({ beNo: "6000001", beType: "W", kind: "warehousing", challans: [], warehouse: { warehouseCode: "WH0001" } });
    expect(be.bond).toEqual({ bondNo: "2000000001", port: "INXXX4", bondCode: "EB", debitAmount: 1000000 });
    expect(be.invoices).toHaveLength(1);
    expect(be.invoices[0]!.items.map((item) => item.serial)).toEqual([1, 2, 3]);
    expect(be.invoices[0]!.assessableValue).toBe(30000);
    expect(be.items.map((item) => item.itemSerial)).toEqual([1, 2, 3]);
    expect(be.totals).toEqual({ assessableValue: 30000, totalDuty: 5437.5, bcd: 2250, sws: 0, igst: 1687.5, healthCess: 1500 });
  });

  test("reports a summary that does not match the items instead of hiding it", async () => {
    const { warnings } = await read(await exBond({ summaryDuty: "3700" }));
    expect(warnings).toEqual(["The items' duty adds up to 3625, but the summary shows 3700."]);
  });

  test("refuses a PDF that is not a bill of entry", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([612, 792]).drawText("Tax invoice 123", { x: 50, y: 700, size: 12, font });
    await expect(read(await doc.save())).rejects.toThrow(/not an ICEGATE bill of entry/);
  });
});

describe("the generic layout reader covers the same bills", () => {
  // document.bill_of_entry is a typed wrapper over document.read_layout and one spec file. This proves the generic
  // path alone returns the same data, so the wrapper can be retired without losing anything.
  for (const [name, make] of [["ex-bond", exBond], ["warehousing", inBond]] as const) {
    test(`document.read_layout with the spec returns what document.bill_of_entry returns: ${name}`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "yoraito-be-"));
      try {
        const path = join(dir, "be.pdf");
        writeFileSync(path, await make());
        const typed = await billOfEntryReadTool.run({ path }) as Read;
        const generic = await documentReadLayoutTool.run({ path, spec: icegateSpec as never }) as { data: unknown; warnings: string[] };
        expect(generic.warnings).toEqual(typed.warnings);
        expect(generic.data).toMatchObject(JSON.parse(JSON.stringify(typed.billOfEntry)));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
