from pathlib import Path
import sys
def once(s, old, new):
    assert s.count(old)==1, old
    return s.replace(old,new,1)
def listings(s):
    s = once(s, 'props.outcome.status === "unknown" ? "Published"', 'props.outcome.status === "unknown" ? "Publication not confirmed"')
    return once(s, 'title="Nothing published yet" body="Apps you publish to a project, workspace or organisation wait here for an approver."', 'title={props.outcome?.status === "unknown" ? "No listing was returned" : "Nothing published yet"} body={props.outcome?.status === "unknown" ? "An empty list does not confirm what happened to the submission." : "Apps you publish to a project, workspace or organisation wait here for an approver."}')
if len(sys.argv)>1:
    sys.stdout.write(listings(sys.stdin.read()))
else:
    for name, updates in {
        'publish.ts': lambda s: once(s, 'Published. The portal did not report a status.', 'Portal did not confirm the status. Check My listings before trying to publish again.'),
        'PublishDialog.tsx': lambda s: once(s, 'outcome.status === "unknown" ? "Published"', 'outcome.status === "unknown" ? "Publication not confirmed"'),
        'MyListings.tsx': listings,
    }.items():
        p=Path('ui/shell/src/pages/library')/name
        p.write_text(updates(p.read_text()))
