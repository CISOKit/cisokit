import { Submissions, SupplierLink } from "../uplift/supplier-questionnaires/Supplier";
import { useState } from "react";
import { csvDocument, downloadCsv } from "../../lib/csv-cell";

type Item = {question:string; answer:string; comment:string; evidence:string; status:string; reviewer?:string};
export type Round = {number:number; opened?:string; decision?:string; items:Item[]; submissions?:{at:string;message:string;responses:{question:string;answer:string}[]}[]};

export function importAnswers(csv:string, items:Item[]) {
  const rows:string[][] = [];
  let row:string[] = [], value = "", quoted = false, closed = false;
  const text = csv.replace(/^\uFEFF/, "").replace(/\r\n?/g,"\n") + "\n";
  for (let i=0; i<text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i+1] === '"') { value += ch; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === "," || ch === "\n") {
      row.push(value);
      value = ""; closed = false;
      if (ch === "\n") {
        if (row.length > 1 || row[0]) rows.push(row);
        row = [];
      }
    } else if (closed || (ch === '"' && value)) throw Error();
    else if (ch === '"') quoted = true;
    else value += ch;
  }
  if (quoted || rows.shift()?.join("|") !== "Question|Answer") throw Error();
  const answers = new Map<string,string>();
  const seen = new Set<string>();
  for (const cells of rows) {
    const [question, answer] = cells;
    if (cells.length !== 2 || !question.trim() || seen.has(question) || answer.length > 16000) throw Error();
    seen.add(question);
    if (answer.trim()) answers.set(question,answer.trim());
  }
  let count = 0;
  const next = items.map(item => {
    const answer = answers.get(item.question);
    if (!answer) return item;
    count++;
    if (answer === item.answer) return item;
    return {...item, answer, status:"Answered"};
  });
  return {next, count, unmatched:answers.size-count};
}

export function Questionnaire({rounds, evidence, writable, save, vendor}: {
  vendor?:{id:string;updated:string};
  rounds:Round[]; evidence:Record<string,string>[]; writable:boolean; save:(body:object)=>Promise<unknown>
}) {
  const current = rounds.at(-1);
  const [items,setItems] = useState(current?.items || []);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const missingComment = items.findIndex(item => item.status === "Follow up" && !item.comment.trim());
  const outstanding = items.filter(item => item.status !== "Accepted").length;
  const update = (i:number, patch:Partial<Item>) => setItems(old => old.map((item,j) => i===j ? {...item,...patch} : item));
  async function submit(action:string) {
    if (busy) return;
    setBusy(true);
    setMessage("Saving supplier questionnaire...");
    try { await save({action,items}); location.reload(); }
    catch { setBusy(false); setMessage("Could not save. Refresh to check for a newer round or missing evidence."); }
  }
  return <section className="admin-work grid min-w-0 gap-3">
    <h3>Supplier questionnaire</h3>
    {!current && <p>{writable ? "Start a round, download the questions and share them with the supplier. Import or enter their answers here." : "No supplier questionnaire rounds yet."}</p>}
    {writable && <button disabled={busy || (!!current && items !== current.items)} onClick={() => submit("open")}>{current ? "Start another round" : "Start questionnaire"}</button>}
    {current && writable && vendor && outstanding > 0 && <SupplierLink key={vendor.updated} {...vendor} disabled={busy || items !== current.items}/>}
    {current && <details open>
      <summary>Round {current.number}</summary>
      <Submissions round={current}/>
      <button onClick={() => downloadCsv(csvDocument([["Question","Answer"],...items.map(i => [i.question,i.answer])]),"questionnaire.csv")}>Download questionnaire</button>
      {writable && <label>Import answers<input disabled={busy} type="file" accept=".csv" onChange={async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        setBusy(true);
        setMessage("Reading supplier answers...");
        try {
          if (file.size > 1024*1024) throw Error();
          const {next,count,unmatched} = importAnswers(await file.text(),items);
          setItems(next);
          setMessage(count+" of "+items.length+" answers imported. Unmatched questions: "+unmatched+". Save to keep changes.");
        } catch { setMessage("Use a CSV under 1 MiB with Question and Answer columns and unique questions."); }
        finally { setBusy(false); e.target.value = ""; }
      }}/></label>}
      {items.map((item,i) => <fieldset className="admin-panel" data-awaiting={item.status !== "Accepted" || undefined} key={item.question} disabled={!writable || busy}>
        <legend tabIndex={-1}>{item.question}</legend>
        <label>Answer<textarea value={item.answer} onChange={e=>update(i,{answer:e.target.value,status:e.target.value.trim()?"Answered":"Open"})}/></label>
        <label>Evidence<select aria-label={"Evidence for question " + (i + 1)} value={item.evidence} onChange={e=>update(i,{evidence:e.target.value,status:item.answer.trim()?"Answered":"Open"})}>
          <option value="">No attachment</option>{evidence.map(r=><option value={r.id} key={r.id}>{r.title}</option>)}
        </select></label>
        <label>Reviewer comment<input required={item.status === "Follow up"} value={item.comment} onChange={e=>update(i,{comment:e.target.value})}/></label>
        <label>Item status<select value={item.status} onChange={e=>update(i,{status:e.target.value})}>
          {["Open","Answered","Accepted","Follow up"].map(s=><option key={s}>{s}</option>)}
        </select></label>
        {item.reviewer && <p>Last updated by {item.reviewer}</p>}
      </fieldset>)}
      {outstanding > 0 && <div><button type="button" className="admin-detail" onClick={e => e.currentTarget.closest("details")?.querySelector<HTMLElement>("[data-awaiting] legend")?.focus()}>Answers awaiting acceptance: {outstanding}</button> Accept every answer and record a vendor decision to complete the review.</div>}
      {missingComment >= 0 && <p role="alert">Add a reviewer comment for question {missingComment + 1} to explain the follow up.</p>}
      {writable && <button disabled={busy || missingComment >= 0} onClick={()=>submit("review")}>Save answers and review</button>}
    </details>}
    <p role="status">{message}</p>
    {rounds.slice(0,-1).map(round=><details key={round.number}><summary>Round {round.number} {round.opened?.slice(0,10)} {round.decision}</summary>
      <Submissions round={round}/>
      {round.items.map(i=><p key={i.question}>{i.question} {i.answer} ({i.status}) {i.comment} {i.reviewer}
        {i.evidence && <a href={"/evidence-vault#"+i.evidence}>Evidence</a>}</p>)}</details>)}
  </section>;
}
