import test from "node:test";
import assert from "node:assert/strict";
import { buildOnchainIntelligence } from "../src/onchain-intelligence.js";

test("summarizes observed fee payers, mints and repeated transfer edges", async () => {
  const rows = [
    {signature:"a",fee_payer:"wallet1",token_transfers_json:JSON.stringify([{mint:"mint1",from:"x",to:"y"},{mint:"mint1",from:"x",to:"y"}]),received_at:"2027-01-01T00:00:00Z"},
    {signature:"b",fee_payer:"wallet1",token_transfers_json:JSON.stringify([{mint:"mint2",from:"x",to:"z"}]),received_at:"2027-01-01T00:01:00Z"},
    {signature:"c",fee_payer:"wallet2",token_transfers_json:"bad",received_at:"2027-01-01T00:02:00Z"}
  ];
  const env={DB:{prepare(){return {all:async()=>({results:rows})}}}};
  const result=await buildOnchainIntelligence(env);
  assert.equal(result.sampleEvents,3);
  assert.equal(result.uniqueFeePayers,2);
  assert.equal(result.tokenTransferObservations,3);
  assert.deepEqual(result.topFeePayers[0],{address:"wallet1",count:2});
  assert.deepEqual(result.topTokenMints[0],{mint:"mint1",count:2});
  assert.deepEqual(result.repeatedTransferEdges[0],{edge:"x=>y",count:2});
  assert.equal(result.mode,"OBSERVATION_ONLY");
});
