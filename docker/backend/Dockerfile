# The backend, built from the pinned upstream commit with one package raised to its patched
# version. Upstream resolves Microsoft.Bcl.Cryptography 10.0.2 transitively and builds with
# warnings as errors, so the advisory GHSA-jhxf-6qff-p2jg (2026-12-10) stops the restore.
# Patching keeps NuGet's audit on, rather than switching it off. See the amendment to
# docs/adr/0002-pin-upstream-app-versions.md for the evidence and for when to delete this file.
#
# The source arrives as the `upstream` context, pinned in docker-compose.yml. Everything after
# the patch mirrors upstream's own Dockerfile at that commit: re-check it on every pin bump.

FROM mcr.microsoft.com/dotnet/sdk:10.0.402 AS build
WORKDIR /src
COPY --from=upstream . .

# The greps make this fail loudly if upstream restructures either file.
RUN sed -i 's#<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>#&\n    <CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled>#' Directory.Build.props \
    && sed -i '0,/<PackageVersion /s##<PackageVersion Include="Microsoft.Bcl.Cryptography" Version="10.0.16" />\n    &#' Directory.Packages.props \
    && grep -q CentralPackageTransitivePinningEnabled Directory.Build.props \
    && grep -q 'Include="Microsoft.Bcl.Cryptography"' Directory.Packages.props

# --force-evaluate, not --locked-mode: upstream's lock files still name 10.0.2.
RUN dotnet restore Conduit.slnx --force-evaluate \
    && dotnet run --project build/build.csproj --no-restore -- publish --check-format

FROM mcr.microsoft.com/dotnet/aspnet:10.0.13
WORKDIR /app
COPY --from=build /src/publish .
RUN mkdir /data && chown app:app /data
ENV Database__Provider=sqlite \
    ConnectionStrings__Conduit="Data Source=/data/realworld.db"
USER app
EXPOSE 8080
ENTRYPOINT ["dotnet", "Conduit.dll"]
