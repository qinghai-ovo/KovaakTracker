export interface CsvReadableFile {
  name: string;
  lastModified?: number;
  text(): Promise<string>;
}
