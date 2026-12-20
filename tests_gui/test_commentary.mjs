import assert from "node:assert/strict";
import {readFileSync, existsSync} from "node:fs";
const root = new URL("../gui/static/",import.meta.url);
globalThis.document = {getElementById:()=>({})};
const source = readFileSync(new URL("commentary.js",root));
const {commentary} = await import("data:text/javascript;base64,"+source.toString("base64"));
function explain(plan,name,snapshot={},team={}){
    const transition={executed_decision:{plan},executed_action:{name},team,pre_snapshot:{battery:4}};
    const words=commentary({transition,snapshot:{battery:3,...snapshot}});
    for(const clip of words) assert.ok(existsSync(new URL("assets/commentary/"+clip+".mp3",root)));
    return words;
}
assert.deepEqual(explain({conflict:true,payload:"CAPTURE"},"RECHARGE"),["critical"]);
assert.deepEqual(explain({conflict:true},"TRANSMIT"),["priority","transmit"]);
assert.deepEqual(explain({goal:"Energy",reason:"limit",previous:"Science"},"RECHARGE",{},{end:"charged"}),["energy","recharge","charged"]);
assert.deepEqual(explain({goal:"Science"},"CAPTURE",{terminated:true,battery:0,metrics:{success:false}}),["capture","empty"]);
assert.deepEqual(explain({},"TRANSMIT",{terminated:true,metrics:{success:true}}),["transmit","win"]);
