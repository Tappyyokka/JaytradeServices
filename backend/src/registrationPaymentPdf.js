"use strict";

const PDFDocument = require("pdfkit");

function inr(paise) {
    const value = (Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `INR ${value}`;
}

function generateRegistrationPaymentAcknowledgementPdf(ack) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: "A4", margins: { top: 48, bottom: 48, left: 52, right: 52 }, bufferPages: true, compress: false, info: { Title: "Indipay Payment Acknowledgement", Author: "Indipay" } });
        const chunks = [];
        doc.on("data", (chunk) => chunks.push(chunk));
        doc.on("error", reject);
        doc.on("end", () => resolve(Buffer.concat(chunks)));

        const navy = "#14233B", orange = "#F08B28", muted = "#657287", line = "#DCE3EA";
        const width = doc.page.width - 104;
        doc.fillColor(navy).font("Helvetica-Bold").fontSize(22).text("INDIPAY", 52, 48);
        doc.fillColor(orange).fontSize(9).text("CUSTOMER MONEY", 52, 76, { characterSpacing: 1.1 });
        doc.fillColor(navy).fontSize(20).text("Payment acknowledgement", 52, 112);
        doc.fillColor("#9A5A00").fontSize(11).font("Helvetica-Bold").text("SYNTHETIC TEST DOCUMENT", 52, 144);
        doc.moveTo(52, 166).lineTo(doc.page.width - 52, 166).strokeColor(line).stroke();

        doc.fillColor("#267B48").font("Helvetica-Bold").fontSize(14).text("PAYMENT RECORDED", 52, 188);
        doc.fillColor(muted).font("Helvetica").fontSize(10).text("This document acknowledges a Customer Money debit recorded by Indipay.", 52, 210, { width });
        doc.fillColor(navy).font("Helvetica-Bold").fontSize(20).text(inr(ack.amountPaise), 52, 242);
        doc.fillColor(muted).font("Helvetica").fontSize(10).text("Amount debited", 52, 269);

        const rows = [
            ["Payment reference", ack.paymentReference], ["Application reference", ack.applicationReference],
            ["Service", ack.service], ...(ack.customerName ? [["Customer", ack.customerName]] : []),
            ["Payment method", "Customer Money"],
            ["Payment timestamp", new Date(ack.paymentTimestamp).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "long", timeZone: "Asia/Kolkata" })],
            ["Ledger transaction reference", ack.ledgerReference], ["Balance after debit", inr(ack.postPaymentBalancePaise)],
        ];
        let y = 302;
        for (const [label, value] of rows) {
            doc.moveTo(52, y).lineTo(doc.page.width - 52, y).strokeColor(line).lineWidth(0.6).stroke();
            doc.fillColor(muted).font("Helvetica").fontSize(9).text(label, 52, y + 10, { width: 150 });
            doc.fillColor(navy).font("Helvetica-Bold").fontSize(9).text(String(value), 210, y + 9, { width: width - 158, lineGap: 2 });
            const textHeight = doc.heightOfString(String(value), { width: width - 158, font: "Helvetica-Bold", fontSize: 9, lineGap: 2 });
            y += Math.max(32, textHeight + 18);
        }
        y += 13;
        doc.roundedRect(52, y, width, 68, 6).fill("#FFF5E5");
        doc.fillColor("#8B5A0B").font("Helvetica-Bold").fontSize(11).text("REGISTRATION CONFIRMATION PENDING", 64, y + 12, { width: width - 24 });
        doc.fillColor("#6D5734").font("Helvetica").fontSize(9).text("Jaytrade has not confirmed registration. This payment acknowledgement is not a registration confirmation or certificate.", 64, y + 31, { width: width - 24, lineGap: 2 });
        doc.fillColor(muted).fontSize(8).text("Generated from the recorded payment and linked ledger entry. No registration completion is represented.", 52, doc.page.height - 68, { width, align: "center" });
        doc.end();
    });
}

module.exports = { generateRegistrationPaymentAcknowledgementPdf, inr };
