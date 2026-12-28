export type Breadcrumb = {
    ts: number;
    category: string;
    message: string;
};
export declare function displayContext(): {
    viewport: number[];
    screen: number[];
} | undefined;
type Listener = {
    endpoint: string;
    record: (message: string, category: string) => void;
};
export declare function observeBrowser(endpoint: string, record: Listener["record"]): () => void;
export {};
