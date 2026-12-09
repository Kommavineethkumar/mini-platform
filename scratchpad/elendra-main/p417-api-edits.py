from sys import stdin, stdout
data=stdin.buffer.read()
old=b'export const deleteSnapshot = (id: string) => req("DELETE", `/snapshots/${enc(id)}`);'
new=b'export const deleteSnapshot = (org: string, id: string, targetAccount: string) =>\n  req("DELETE", `/orgs/${enc(org)}/snapshots/${enc(id)}`, undefined, targetAccount);'
assert data.count(old) == 1
stdout.buffer.write(data.replace(old,new,1))
