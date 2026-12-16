/**
 * WebR-based phyloseq .rds parser.
 * Runs R in the browser via WASM to extract OTU table, taxonomy, and sample metadata.
 */
import type { PhyloseqData, TaxonomyRow, SampleMetadata } from './types.js';

type StatusCallback = (msg: string) => void;

// Lazily initialized WebR instance
let webrInstance: import('webr').WebR | null = null;
let initPromise: Promise<import('webr').WebR> | null = null;

export async function initWebR(onStatus: StatusCallback): Promise<import('webr').WebR> {
  if (webrInstance) return webrInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    onStatus('Initializing WebR runtime...');
    const { WebR } = await import('webr');
    const webr = new WebR({
      repoUrl: 'https://repo.r-wasm.org/'
    });
    await webr.init();
    // phyloseq is not in the WebR binary repo. We manually register a
    // minimal stub namespace using the same mechanism R uses internally,
    // so readRDS() can restore S4 objects without loading the real package.
    onStatus('Setting up R environment...');
    await webr.evalRVoid(`
      if (!isNamespaceLoaded("phyloseq")) {
        # Build a minimal namespace environment the same way base R does
        ns   <- new.env(parent = .BaseNamespaceEnv, hash = TRUE)
        ns$.packageName <- "phyloseq"
        info <- new.env(hash = TRUE, parent = baseenv())
        ns[[".__NAMESPACE__."]] <- info
        assign("spec", c(name = "phyloseq", version = "1.44.0"), envir = info)

        # Insert into R's internal namespace registry
        reg <- .Internal(getNamespaceRegistry())
        reg[["phyloseq"]] <- ns

        # Register stub S4 classes into that namespace
        setClass("otu_table",
          contains = "matrix",
          slots    = c(taxa_are_rows = "logical"),
          where    = ns)
        setClass("taxonomyTable", contains = "matrix",     where = ns)
        setClass("sample_data",   contains = "data.frame", where = ns)
        setClass("phyloseq",
          slots = c(otu_table = "ANY", tax_table = "ANY",
                    sam_data  = "ANY", phy_tree  = "ANY", refseq = "ANY"),
          where = ns)
      }
    `);
    onStatus('WebR ready.');
    webrInstance = webr;
    return webr;
  })();

  return initPromise;
}

export function isWebRReady(): boolean {
  return webrInstance !== null;
}

/**
 * Parse a .rds file containing a phyloseq object.
 * Returns structured PhyloseqData for downstream TypeScript computations.
 */
export async function parsePhyloseq(
  file: File,
  webr: import('webr').WebR,
  onStatus: StatusCallback
): Promise<PhyloseqData> {
  onStatus('Reading file...');
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Write file to WebR virtual filesystem
  await webr.FS.writeFile('/tmp/input.rds', bytes);

  onStatus('Parsing R object...');

  // R script: extract OTU table, taxonomy, sample data from phyloseq.
  // Result is stored in `.bf_res` (a session variable) so the large OTU vector
  // can be pulled across to JS as a typed array, separately from the small
  // string/scalar fields — avoiding toJs() boxing the whole matrix.
  const extractScript = `
    .bf_res <- tryCatch({
      obj <- readRDS("/tmp/input.rds")

      if (inherits(obj, c("phyloseq", "otu_table", "taxonomyTable"))) {
        # ── S4 slot access (no library(phyloseq) needed) ──────────────────
        # Unwrap to the phyloseq top-level if needed
        ps <- if (inherits(obj, "phyloseq")) obj else stop("Pass a full phyloseq object")

        # OTU table
        otu_slot      <- slot(ps, "otu_table")
        otu           <- slot(otu_slot, ".Data")            # raw matrix
        taxa_are_rows <- slot(otu_slot, "taxa_are_rows")
        if (!taxa_are_rows) otu <- t(otu)                  # ensure taxa x samples

        # Taxonomy table (optional)
        tax <- tryCatch({
          tax_slot <- slot(ps, "tax_table")
          as.data.frame(slot(tax_slot, ".Data"), stringsAsFactors = FALSE)
        }, error = function(e) data.frame(row.names = rownames(otu)))

        # Sample data (optional) — sam_data slot is a data.frame subclass
        samp <- tryCatch({
          sd <- slot(ps, "sam_data")
          as.data.frame(sd, stringsAsFactors = FALSE)
        }, error = function(e) data.frame(row.names = colnames(otu)))

        # Align taxonomy and sample rows to the OTU table BY NAME.
        # Raw S4 slot access does not guarantee the tax_table / sample_data rows
        # share the otu_table's order or row count the way phyloseq's accessors do.
        # The taxonomy is later flattened column-major using nrow(otu); any
        # row-count/order mismatch would drift later rank columns (Genus/Species)
        # into the wrong cells, producing spurious "Unknown" values.
        if (ncol(tax) > 0 && !is.null(rownames(tax))) {
          tax <- tax[match(rownames(otu), rownames(tax)), , drop = FALSE]
        }
        if (ncol(samp) > 0 && !is.null(rownames(samp))) {
          samp <- samp[match(colnames(otu), rownames(samp)), , drop = FALSE]
        }

      } else if (is.matrix(obj) || is.data.frame(obj)) {
        otu  <- as.matrix(obj)
        tax  <- data.frame(row.names = rownames(otu))
        samp <- data.frame(sample_id = colnames(otu), row.names = colnames(otu))
      } else {
        stop(paste("Unsupported object type:", paste(class(obj), collapse = ", ")))
      }

      # Flatten otu column-major: element [s*nTaxa + t] = otu[t+1, s+1]
      # JS reconstructs with otuMatrix[t*nSamples + s] = otuVec[s*nTaxa + t]
      otu_flat <- as.numeric(as.vector(otu))

      # Tax table: may have 0 columns
      tax_ranks_  <- if (ncol(tax) > 0) colnames(tax) else character(0)
      tax_values_ <- if (ncol(tax) > 0) as.character(as.vector(as.matrix(tax))) else character(0)

      # Sample data: may have 0 columns
      samp_cols_   <- if (ncol(samp) > 0) colnames(samp) else character(0)
      samp_values_ <- if (ncol(samp) > 0) unlist(lapply(seq_len(ncol(samp)), function(i) as.character(samp[[i]]))) else character(0)

      list(
        otu_matrix    = otu_flat,
        n_taxa        = nrow(otu),
        n_samples     = ncol(otu),
        sample_names  = as.character(colnames(otu)),
        taxa_names    = as.character(rownames(otu)),
        tax_ranks     = tax_ranks_,
        tax_values    = tax_values_,
        samp_cols     = samp_cols_,
        samp_values   = samp_values_,
        is_raw_counts = all(otu == floor(otu), na.rm = TRUE)
      )
    }, error = function(e) {
      list(error = conditionMessage(e))
    })
  `;

  await webr.evalRVoid(extractScript);

  const rErr = await webr.evalRString('if (is.null(.bf_res$error)) "" else as.character(.bf_res$error)[1]');
  if (rErr) {
    await webr.evalRVoid('rm(.bf_res)');
    throw new Error(`R parsing failed: ${rErr}`);
  }

  const nTaxa = await webr.evalRNumber('.bf_res$n_taxa');
  const nSamples = await webr.evalRNumber('.bf_res$n_samples');
  const isRawCounts = await webr.evalRBoolean('.bf_res$is_raw_counts');

  onStatus('Transferring matrix...');

  // Pull the OTU vector as a Float64Array (no per-element boxing). It is
  // column-major (sample-major): otuVec[s * nTaxa + t] = otu[t, s].
  const otuObj = await webr.evalR('.bf_res$otu_matrix');
  const otuVec = await (otuObj as unknown as { toTypedArray(): Promise<Float64Array> }).toTypedArray();
  await webr.destroy(otuObj);

  // The remaining fields are small (names + flattened taxonomy/metadata strings),
  // so toJs() on this subset is cheap.
  const metaObj = await webr.evalR(
    '.bf_res[c("sample_names","taxa_names","tax_ranks","tax_values","samp_cols","samp_values")]'
  );
  const metaJs = await metaObj.toJs() as unknown as { names: string[] | null; values: Array<{ values: unknown[] }> };
  await webr.destroy(metaObj);
  await webr.evalRVoid('rm(.bf_res); invisible(gc(FALSE))');

  if (!metaJs.names || !metaJs.values) {
    throw new Error('WebR returned unexpected structure — check browser console for R errors');
  }
  const data: Record<string, unknown[]> = {};
  metaJs.names.forEach((name, i) => {
    data[name] = Array.from((metaJs.values[i]?.values ?? []) as unknown[]);
  });

  onStatus('Structuring data...');

  const sampleNames = data['sample_names'] as string[];
  const taxaNames = data['taxa_names'] as string[];
  const taxRanks = data['tax_ranks'] as string[];
  const taxValues = data['tax_values'] as string[];
  const sampCols = data['samp_cols'] as string[];
  const sampValues = data['samp_values'] as string[];

  // Transpose sample-major → taxa-major (otuMatrix[t * nSamples + s]) using typed
  // arrays throughout, so no boxed numbers are ever allocated.
  const otuMatrix = new Float64Array(nTaxa * nSamples);
  for (let t = 0; t < nTaxa; t++) {
    for (let s = 0; s < nSamples; s++) {
      otuMatrix[t * nSamples + s] = otuVec[s * nTaxa + t];
    }
  }

  // Reconstruct taxonomy rows
  const taxonomy: TaxonomyRow[] = [];
  for (let t = 0; t < nTaxa; t++) {
    const row: TaxonomyRow = {};
    for (let r = 0; r < taxRanks.length; r++) {
      const val = taxValues[r * nTaxa + t];
      row[taxRanks[r]] = val == null || val === 'NA' || val === '' ? undefined : val;
    }
    taxonomy.push(row);
  }

  // Reconstruct sample metadata
  const sampleData: SampleMetadata[] = [];
  for (let s = 0; s < nSamples; s++) {
    const row: SampleMetadata = {};
    for (let c = 0; c < sampCols.length; c++) {
      const val = sampValues[c * nSamples + s];
      // R's NA arrives as null. Keep it as an empty string (= missing) — never
      // let Number(null) turn it into a real 0.
      if (val == null || val === 'NA') { row[sampCols[c]] = ''; continue; }
      // Text that a number would not reproduce (e.g. "007") stays as written;
      // the column's type is decided later, see columnTypes.ts.
      const num = Number(val);
      row[sampCols[c]] = String(num) === val && Number.isFinite(num) ? num : val;
    }
    sampleData.push(row);
  }

  return { otuMatrix, nTaxa, nSamples, sampleNames, taxaNames, taxonomy, ranks: taxRanks, sampleData, isRawCounts };
}

/**
 * Parse a CSV file as OTU table (taxa as rows, samples as columns).
 * First column = taxon IDs, first row = sample names (optional header row).
 */
export async function parseCSV(file: File, onStatus: StatusCallback): Promise<PhyloseqData> {
  onStatus('Parsing CSV...');
  const { default: Papa } = await import('papaparse');

  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(file, {
      complete(results) {
        const rows = results.data.filter(r => r.some(c => c.trim() !== ''));
        if (rows.length < 2) return reject(new Error('CSV has fewer than 2 rows'));

        const header = rows[0];
        const sampleNames = header.slice(1).map(h => h.trim());
        const nSamples = sampleNames.length;

        const taxaNames: string[] = [];
        const otuFlat: number[] = [];

        for (let i = 1; i < rows.length; i++) {
          const row = rows[i];
          taxaNames.push(row[0]?.trim() ?? `OTU_${i}`);
          for (let j = 1; j <= nSamples; j++) {
            otuFlat.push(Number(row[j] ?? 0));
          }
        }

        const nTaxa = taxaNames.length;
        const otuMatrix = new Float64Array(otuFlat);
        // CSV is already taxa x samples row-major

        // Basic taxonomy from taxon name
        const taxonomy = taxaNames.map(name => {
          const parts = name.split(';').map(p => p.trim());
          return {
            Kingdom: parts[0],
            Phylum: parts[1],
            Class: parts[2],
            Order: parts[3],
            Family: parts[4],
            Genus: parts[5],
            Species: parts[6]
          };
        });

        const sampleData = sampleNames.map(name => ({ sample_id: name }));
        const isRawCounts = otuFlat.every(v => v === Math.floor(v));

        onStatus(`Parsed ${nSamples} samples × ${nTaxa} taxa from CSV.`);
        resolve({
          otuMatrix, nTaxa, nSamples, sampleNames, taxaNames, taxonomy,
          ranks: ['Kingdom', 'Phylum', 'Class', 'Order', 'Family', 'Genus', 'Species'],
          sampleData, isRawCounts
        });
      },
      error(err) {
        reject(new Error(`CSV parse error: ${err.message}`));
      }
    });
  });
}
