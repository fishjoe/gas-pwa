function parseReceipt(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const merchant =
    lines.find((line) => !/^(?:receipt|tax invoice|gst receipt)$/i.test(line)) || "";
  let date = "";
  const yearFirst = text.match(/\b(20\d{2})[./-](\d{1,2})[./-](\d{1,2})\b/);
  const dayFirst = text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/);
  const compactDate = text.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
  const setDate = (year, month, day) => {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth) {
      date = `${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}`;
    }
  };
  if (yearFirst) {
    setDate(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
  } else if (dayFirst) {
    setDate(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]));
  } else if (compactDate) {
    setDate(Number(compactDate[1]), Number(compactDate[2]), Number(compactDate[3]));
  }

  const timeMatch =
    text.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i) ||
    text.match(/\b(?:time|transaction time)\s*[:#]?\s*(\d{2})(\d{2})\b/i);
  let time = "";
  if (timeMatch) {
    let hours = Number(timeMatch[1]);
    const minutes = Number(timeMatch[2]);
    const meridiem = timeMatch[3]?.toLowerCase();
    if (minutes < 60 && hours <= (meridiem ? 12 : 23)) {
      if (meridiem) {
        hours = (hours % 12) + (meridiem === "pm" ? 12 : 0);
      }
      time = `${String(hours).padStart(2, "0")}${String(minutes).padStart(2, "0")}`;
    }
  }

  const gstMatch = text.match(
    /\bGST(?:\s*(?:no\.?|number|registration|reg\.?))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,})/i
  );
  const adress =
    lines.find((line) =>
      /^\d[\w/-]*\s+.+\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|terrace|tce|place|pl|highway|hwy)\b/i.test(line)
    ) || "";

  let amount = "";
  const totalLabel = /\b(?:grand\s*total|amount\s*due|balance\s*due|amount\s*paid|total\s*(?:paid|due)?)\b/i;
  for (let index = 0; index < lines.length; index += 1) {
    const label = totalLabel.exec(lines[index]);
    if (!label) {
      continue;
    }
    const candidateText = [
      lines[index].slice(label.index + label[0].length),
      lines[index + 1] || ""
    ].join(" ");
    const matches = [...candidateText.matchAll(/\$?\s*(\d[\d,]*(?:\.\d{1,2})?)/g)];
    if (matches.length > 0) {
      amount = Number(matches[matches.length - 1][1].replace(/,/g, ""));
      break;
    }
  }

  return {
    amount,
    merchant,
    gst: gstMatch ? gstMatch[1] : "",
    adress,
    time,
    date
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { parseReceipt };
} else {
  window.parseReceipt = parseReceipt;
}
