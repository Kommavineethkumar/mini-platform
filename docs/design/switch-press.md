# Switch press stretch

Every `.mini-switch` in Mini now answers a press before it flips. While the pointer is down, the thumb grows from 14px
to 18px toward the side it is about to move to; its far edge stays where it was. On release it slides across and
settles back to its round shape, so the toggle feels like a small physical thing being pushed.

Idea taken from affectUI's switch (the thumb that stretches while held). No code or art was copied.

- CSS only, in `ui/kit/src/tokens.css`: the thumb also eases `width`, and two `:active` rules set the stretched width
  and, when on, a shorter shift (8px instead of 12px) so the right edge does not move.
- Disabled switches do not stretch.
- Reduced or off motion: the existing rules already switch the thumb's transitions off, so the stretch snaps rather than
  eases.
- Forced colours keep their own rules; the stretch only changes size, never colour.
- On by default as polish. No setting.
