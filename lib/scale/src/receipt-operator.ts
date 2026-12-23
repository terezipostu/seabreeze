/** The account that imported an Excel weighing is not the scale operator.
 * This label is only for printed copies. Keep authorship and print logs intact. */
export function receiptOperator(record: {
  origin: string;
  operationType: string;
  createdByName: string | null;
}) {
  return record.origin === "historical_excel" && record.operationType === "scale"
    ? "Tərəzi Operatoru"
    : record.createdByName;
}
