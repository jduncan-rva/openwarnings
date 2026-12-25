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

func runDistill(args []string) error {
	fs := flag.NewFlagSet("distill", flag.ContinueOnError)
	taxPath := fs.String("taxonomy", filepath.Join("taxonomy", "taxonomy.yaml"), "path to canonical taxonomy YAML")
	btwCache := fs.String("btw-cache", filepath.Join(".cache", "btw"), "path to local BTW cache directory")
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
	if err := fs.Parse(args); err != nil {
		return err
	}
	idx, err := taxonomy.Load(*taxPath)
	if err != nil {
		return err
	}
	manifest, err := pack.Run(pack.Options{
		Taxonomy:  idx,
		WorksPath: *worksPath,
		OutDir:    *outDir,
		Version:   *version,
		Now:       time.Now().UTC(),
	})
	if err != nil {
		return err
	}
	fmt.Printf("pack complete: version=%s works=%d warnings=%d assertions=%d artifacts=%d out=%s\n",
		manifest.Version, manifest.Counts.Works, manifest.Counts.Warnings, manifest.Counts.Assertions, len(manifest.Artifacts), *outDir)
	return nil
}
