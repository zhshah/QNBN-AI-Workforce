import { memo } from "react";
import { UserRound } from "lucide-react";

// An imaginary data page in the style of a State of Qatar passport for the face-match demonstration: drawn in HTML,
// marked SPECIMEN · DEMO all over, with the presenter's photo and a fictional number (from the server's specimen data,
// valid MRZ check digits). No national emblem or security feature of a real document is imitated.

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const day = (iso) => `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

const fieldsOf = (s) => [
  ["type", "Type", "النوع", "P"],
  ["code", "Country code", "رمز الدولة", s.state],
  ["number", "Passport No.", "رقم الجواز", s.number],
  ["surname", "Surname", "اللقب", s.surname.toUpperCase(), true],
  ["given", "Given names", "الاسم", s.given.toUpperCase(), true],
  ["nationality", "Nationality", "الجنسية", "QATARI"],
  ["sex", "Sex", "الجنس", s.sex],
  ["birth", "Date of birth", "تاريخ الميلاد", day(s.birth)],
  ["issued", "Date of issue", "تاريخ الإصدار", day(s.issued)],
  ["expiry", "Date of expiry", "تاريخ الانتهاء", day(s.expiry)],
  ["authority", "Authority", "جهة الإصدار", "SPECIMEN"],
];

// The serrated edge between white and maroon, nine points.
const SERRATION = `M0 0H10${Array.from({ length: 9 }, (_, i) => `L20 ${i * 10 + 5}L10 ${i * 10 + 10}`).join("")}V90H0Z`;

function Chip() {
  return (
    <svg className="fid-pp-chip" viewBox="0 0 40 26" aria-hidden="true">
      <rect x="1" y="1" width="38" height="24" rx="4" />
      <circle cx="20" cy="13" r="5.5" />
      <path d="M1 9h12M1 17h12M27 9h12M27 17h12M20 1v6.5M20 19v6" />
    </svg>
  );
}

/** `scan`: "page" (a light reads the page), "photo" (the chip photo is read), "done" (matched), or null. */
export default memo(function SpecimenPassport({ specimen, photo, scan = null, photoOverlay = null }) {
  return (
    <div className={`fid-pp${scan ? ` is-${scan}` : ""}`} role="img" aria-label={`Specimen passport data page for ${specimen.given} ${specimen.surname} (demonstration, not a real document)`}>
      <div className="fid-pp-head">
        <svg className="fid-pp-serration" viewBox="0 0 20 90" preserveAspectRatio="none" aria-hidden="true">
          <path d={SERRATION} />
        </svg>
        <span className="fid-pp-seal" aria-hidden="true">
          <b>QAT</b>
        </span>
        <span className="fid-pp-state">
          <b>STATE OF QATAR</b>
          <span lang="ar" dir="rtl">
            دولة قطر
          </span>
        </span>
        <span className="fid-pp-kind">
          <b>PASSPORT</b>
          <span lang="ar" dir="rtl">
            جواز سفر
          </span>
        </span>
        <Chip />
      </div>
      <div className="fid-pp-body">
        <figure className="fid-pp-photo">
          {photo ? <img src={photo} alt="" draggable={false} /> : <UserRound aria-hidden="true" />}
          {photoOverlay}
          <i className="fid-pp-brackets" aria-hidden="true" />
          <figcaption>Passport photo</figcaption>
        </figure>
        <dl className="fid-pp-fields">
          {fieldsOf(specimen).map(([key, en, ar, value, wide]) => (
            <div key={key} className={`fid-pp-field is-${key}${wide ? " is-wide" : ""}`}>
              <dt>
                {en} <span lang="ar">/ {ar}</span>
              </dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {photo && <img className="fid-pp-ghost" src={photo} alt="" draggable={false} aria-hidden="true" />}
      </div>
      <div className="fid-pp-mrz" aria-label="Machine-readable zone">
        {specimen.mrz.map((line) => (
          <div key={line} className="fid-pp-mrz-line">
            {[...line].map((c, i) => (
              <span key={i}>{c}</span>
            ))}
          </div>
        ))}
      </div>
      <span className="fid-pp-watermark" aria-hidden="true">
        <b>SPECIMEN · DEMO</b>
        <b lang="ar">نموذج · عرض توضيحي</b>
        <b>SPECIMEN · DEMO</b>
      </span>
      <span className="fid-pp-ribbon" aria-hidden="true">
        SPECIMEN · NOT A TRAVEL DOCUMENT
      </span>
      <i className="fid-pp-sheen" aria-hidden="true" />
      <i className="fid-pp-sweep" aria-hidden="true" />
    </div>
  );
});
