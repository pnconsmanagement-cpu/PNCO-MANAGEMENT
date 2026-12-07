/**
 * TẢI THƯ VIỆN NẶNG KHI CẦN (lazy load)
 * xlsx (~420KB), jspdf (~340KB), html2canvas-pro (~280KB) chiếm gần 40% mã của app
 * nhưng chỉ dùng khi xuất Excel / in PDF / chụp phiếu lương. Tách ra để mở app nhanh hơn.
 */
let xlsxPromise: Promise<typeof import('xlsx')> | null = null;
export const loadXLSX = () => (xlsxPromise ||= import('xlsx'));

let jspdfPromise: Promise<typeof import('jspdf')> | null = null;
export const loadJsPDF = () => (jspdfPromise ||= import('jspdf'));

let html2canvasPromise: Promise<typeof import('html2canvas-pro')> | null = null;
export const loadHtml2Canvas = () => (html2canvasPromise ||= import('html2canvas-pro'));
