// Tables to work columns out from, opened the way a file is.
import { openTable } from "../src/file/index";
import type { FileSheet, TableFile } from "../src/types";
import { bytesOf } from "./fileKit";

export const csv = (text: string, dayFirst = true): Promise<TableFile> => openTable(bytesOf(text), "t.csv", { dayFirst });
export const sheetFrom = async (text: string): Promise<FileSheet> => (await csv(text)).sheet(0);
export const ORDERS = `Customer,Product,Price,Stock,Amount,Rate,Ordered,Delivered,Status
Lin Chen,Desk,$120.50,4,"$1,482.00",12%,2026-03-02,2026-03-09,Paid
Ana Maria Ruiz,Lamp,$19.99,10,$199.90,5%,2026-03-28,2026-04-02,Open
Omar Said,Chair,$75.00,0,$75.00,12%,2025-12-30,,Paid
Bo,Rug,n/a,3,,8%,2026-01-05,2026-01-05,
`;
export const orders = (): Promise<FileSheet> => sheetFrom(ORDERS);
