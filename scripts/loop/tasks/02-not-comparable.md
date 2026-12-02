model: opus

On the conditions page, the "Research beside the data" table marks base
elevation as "disagree" when it compares the ski area's lowest lift point
(dim_resort.lowest_point_m) with the village or lodging elevation from
research. Those are different quantities, so the verdict is misleading.

- Add a "not comparable" verdict for comparisons of different quantities,
  with a one-line reason in the table ("ski area lowest lift vs village
  elevation").
- Apply it wherever the reconcile code compares different quantities, not
  only base elevation. Keep "agree" and "disagree" for like-for-like values.
- Make the get_conditions MCP tool return the same verdict, from the same
  code.
- Tests: base elevation vs village is "not comparable"; top elevation vs
  top elevation still compares normally.
