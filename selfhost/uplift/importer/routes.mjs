import express from "express";
import { envelopeLimit } from "../../archive.mjs";
import { prepareRestore } from "./prepare.mjs";

export const archiveBody = express.raw({type:"application/octet-stream", inflate:false, limit:envelopeLimit + 8192});

export function validateArchive(req, res) {
  res.set("Cache-Control","no-store");
  const raw = req.body;
  const end = Buffer.isBuffer(raw) ? raw.indexOf(10) : -1;
  if (end < 1 || end > 8192) return res.sendStatus(400);
  try {
    const passphrase = JSON.parse(raw.toString("utf8",0,end));
    const {report} = prepareRestore(passphrase, raw.toString("utf8",end+1));
    return res.json(report);
  } catch (error) {
    const message = ["Unsupported archive version","Archive limit"].includes(error.message)
      ? error.message : "Check the passphrase and the integrity of the encrypted file.";
    return res.status(422).json({message});
  }
}
