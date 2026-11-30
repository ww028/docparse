# retrieval-eval

Go 1.27+ helpers for measuring document retrieval on labeled queries.
`Evaluate` takes cases with expected document IDs and a caller-provided
retrieval function; it reports per-query first-hit rank, hit rate at k and
mean reciprocal rank at k. Unlabeled cases are rejected, and duplicate
document IDs do not occupy extra ranks.

Import `github.com/ww028/docparse/retrieval-eval` and implement `Retrieve`
against your retriever. No models, datasets or service credentials are
shipped. `FitThresholds` learns two cutoffs for three score bands;
`MeasureThresholds` reports accuracy and a confusion matrix. Measure on
separate labeled data before applying the fitted cutoffs.
