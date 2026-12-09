from pathlib import Path
import sys
def transform(s):
    a=s.index('  const [filter, setFilter]')
    b=s.index('  return (',a)
    controller=s[a:b]
    marker='        {res.error && !res.data ?'
    i=s.index(marker,b)
    j=s.index('\n      </div>',i)
    content=s[i:j]
    s=s[:i]+'''        <AccountListings key={listKey} tree={props.tree} account={account} outcome={outcome} />'''+s[j:]
    s=s[:a]+'''  const current = accounts.find(a => a.id === account);
  const listKey = JSON.stringify([account, current?.user.id, current?.orgs.map(o => o.id)]);
  const outcome = account === props.account ? props.outcome : undefined;
  const tone = outcome?.status === "approved" ? "ok" : outcome?.status === "rejected" ? "danger" : "warn";
'''+s[b:]
    s=s.replace('props.outcome && <Banner','outcome && <Banner').replace('props.outcome.status','outcome.status').replace('{props.outcome.text}', '{outcome.text}').replace('onChange={(v) => { setAccount(v); setFilter(undefined); }}','onChange={setAccount}')
    controller=controller[:controller.index('  const tone')]
    s=s.rstrip()+'''

function AccountListings(props: { tree: ContextsTree | undefined; account: string; outcome?: PublishOutcome }) {
  const { account } = props;
'''+controller+'  return <>\n'+content+'\n  </>;\n}\n'
    return s
if len(sys.argv)>1:
    sys.stdout.write(transform(sys.stdin.read()))
else:
    p=Path("ui/shell/src/pages/library/MyListings.tsx")
    p.write_text(transform(p.read_text()))
