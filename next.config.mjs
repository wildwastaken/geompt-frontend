/** @type {import('next').NextConfig} */
const nextConfig = {
    images: {
        remotePatterns: [
            {
                protocol: 'https',
                hostname: 'orthoinfo.aaos.org',
                pathname: '/**',
            },
            {
                protocol: 'https',
                hostname: 'storage.googleapis.com',
                pathname: '/**',
            },
            // Snapshots served by the local backend. Both spellings of the
            // host are listed because next/image matches the hostname exactly.
            {
                protocol: 'http',
                hostname: '127.0.0.1',
                port: '5001',
                pathname: '/**',
            },
            {
                protocol: 'http',
                hostname: 'localhost',
                port: '5001',
                pathname: '/**',
            },
        ],
    },
};

export default nextConfig;
