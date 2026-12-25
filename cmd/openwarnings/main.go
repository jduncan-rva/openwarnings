package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/jduncan-rva/openwarnings/internal/btw"
	"github.com/jduncan-rva/openwarnings/internal/distill"
	"github.com/jduncan-rva/openwarnings/internal/openlibrary"
	"github.com/jduncan-rva/openwarnings/internal/pack"
	"github.com/jduncan-rva/openwarnings/internal/taxonomy"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "validate":
		err = runValidate(os.Args[2:])
	case "fetch":
		err = runFetch(os.Args[2:])
	case "resolve":
		err = runResolve(os.Args[2:])
	case "distill":
		err = runDistill(os.Args[2:])
	case "pack":
		err = runPack(os.Args[2:])
	default:
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, `usage: openwarnings <command> [flags]

commands:
  validate    Validate canonical taxonomy and contributions
  fetch btw   Politely fetch BookTriggerWarnings Category:Books snapshot or incremental edits
  resolve ol  Stream Open Library CC0 dumps to attach OL work IDs, ISBNs, and Wikidata IDs
  distill     Normalize cached open sources + contributions into works.jsonl(.gz)
  pack        Compile taxonomy.json, openwarnings.sqlite(.gz), NOTICE.md, and manifest.json`)
}

func runValidate(args []string) error {
	fs := flag.NewFlagSet("validate", flag.ContinueOnError)
	taxPath := fs.String("taxonomy", filepath.Join("taxonomy", "taxonomy.yaml"), "path to canonical taxonomy YAML")
	contribDir := fs.String("contributions", "contributions", "path to contributions directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	idx, err := taxonomy.Load(*taxPath)
	if err != nil {
		return err
	}
	nContrib, err := distill.ValidateContributions(*contribDir, idx)
	if err != nil {
		return err
	}
	fmt.Printf("ok: taxonomy v%s (%d domains, %d warnings), %d contribution(s)\n",
		idx.Taxonomy.Version, len(idx.Taxonomy.Domains), len(idx.Taxonomy.Warnings), nContrib)
	return nil
}

func runFetch(args []string) error {
	if len(args) < 1 || args[0] != "btw" {
		return fmt.Errorf("usage: openwarnings fetch btw [flags]")
	}
	fs := flag.NewFlagSet("fetch btw", flag.ContinueOnError)
	cacheDir := fs.String("cache", filepath.Join(".cache", "btw"), "local cache directory")
	delay := fs.Duration("delay", btw.DefaultDelay, "minimum delay between API requests (floor 1s)")
	limit := fs.Int("limit", 0, "optional max pages to fetch (0 = all)")
	incremental := fs.Bool("incremental", false, "sync edits since last snapshot via recentchanges")
	force := fs.Bool("force", false, "re-fetch already cached pages")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	res, err := btw.Fetch(context.Background(), btw.FetchOptions{
		CacheDir:    *cacheDir,
		Delay:       *delay,
		Limit:       *limit,
		Incremental: *incremental,
		Force:       *force,
	})
	if err != nil {
		return err
	}
	fmt.Printf("btw fetch complete: listed=%d fetched=%d skipped=%d parsed_ok=%d rejected=%d cache=%s\n",
		res.Listed, res.Fetched, res.Skipped, res.ParsedOK, res.Rejected, res.CachePath)
	return nil
}

func runResolve(args []string) error {
	if len(args) < 1 || args[0] != "ol" {
		return fmt.Errorf("usage: openwarnings resolve ol [flags]")
	}
	fs := flag.NewFlagSet("resolve ol", flag.ContinueOnError)
	btwCache := fs.String("btw-cache", filepath.Join(".cache", "btw"), "path to local BTW cache directory")
	contribDir := fs.String("contributions", "contributions", "path to contributions directory")
	outDir := fs.String("out", filepath.Join(".cache", "openlibrary"), "checkpoint and matches output directory")
	authorsSrc := fs.String("authors", openlibrary.DefaultAuthorsURL, "Open Library authors dump URL or local .txt.gz path")
	worksSrc := fs.String("works", openlibrary.DefaultWorksURL, "Open Library works dump URL or local .txt.gz path")
	editionsSrc := fs.String("editions", openlibrary.DefaultEditionsURL, "Open Library editions dump URL or local .txt.gz path")
	force := fs.Bool("force", false, "ignore existing author/work checkpoints")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	res, err := openlibrary.Resolve(context.Background(), openlibrary.ResolveOptions{
		BTWCacheDir:      *btwCache,
		ContributionsDir: *contribDir,
		OutDir:           *outDir,
		AuthorsSource:    *authorsSrc,
		WorksSource:      *worksSrc,
		EditionsSource:   *editionsSrc,
		Force:            *force,
		Now:              time.Now().UTC(),
	})
	if err != nil {
		return err
	}
	fmt.Printf("ol resolve complete: target_books=%d matched_authors=%d matched_works=%d with_isbn=%d total_isbn13=%d dump_date=%s out=%s\n",
		res.TargetBooks, res.MatchedAuthors, res.MatchedWorks, res.WorksWithISBN, res.TotalISBN13, res.DumpDate, *outDir)
	return nil
}

func runDistill(args []string) error {
	fs := flag.NewFlagSet("distill", flag.ContinueOnError)
	taxPath := fs.String("taxonomy", filepath.Join("taxonomy", "taxonomy.yaml"), "path to canonical taxonomy YAML")
	btwCache := fs.String("btw-cache", filepath.Join(".cache", "btw"), "path to local BTW cache directory")
	olCache := fs.String("ol-cache", filepath.Join(".cache", "openlibrary"), "path to local Open Library cache directory")
	contribDir := fs.String("contributions", "contributions", "path to contributions directory")
	outDir := fs.String("out", "dist", "output directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	idx, err := taxonomy.Load(*taxPath)
	if err != nil {
		return err
	}
	res, err := distill.Run(distill.Options{
		Taxonomy:         idx,
		BTWCacheDir:      *btwCache,
		OLCacheDir:       *olCache,
		ContributionsDir: *contribDir,
		OutDir:           *outDir,
		Now:              time.Now().UTC(),
	})
	if err != nil {
		return err
	}
	fmt.Printf("distill complete: works=%d warnings=%d assertions=%d verified_none=%d unmapped_terms=%d out=%s\n",
		res.Works, res.Warnings, res.Assertions, res.VerifiedNone, res.UnmappedTerms, *outDir)
	return nil
}

func runPack(args []string) error {
	fs := flag.NewFlagSet("pack", flag.ContinueOnError)
	taxPath := fs.String("taxonomy", filepath.Join("taxonomy", "taxonomy.yaml"), "path to canonical taxonomy YAML")
	worksPath := fs.String("works", filepath.Join("dist", "works.jsonl"), "path to works.jsonl")
	outDir := fs.String("out", "dist", "output directory")
	version := fs.String("version", "", "release version (defaults to taxonomy version)")
	contributeURL := fs.String("contribute-url", "", "optional HTTPS base URL for the OpenWarnings contribution intake API")
	if err := fs.Parse(args); err != nil {
		return err
	}
	idx, err := taxonomy.Load(*taxPath)
	if err != nil {
		return err
	}
	manifest, err := pack.Run(pack.Options{
		Taxonomy:      idx,
		WorksPath:     *worksPath,
		OutDir:        *outDir,
		Version:       *version,
		ContributeURL: *contributeURL,
		Now:           time.Now().UTC(),
	})
	if err != nil {
		return err
	}
	fmt.Printf("pack complete: version=%s works=%d warnings=%d assertions=%d artifacts=%d out=%s\n",
		manifest.Version, manifest.Counts.Works, manifest.Counts.Warnings, manifest.Counts.Assertions, len(manifest.Artifacts), *outDir)
	return nil
}
